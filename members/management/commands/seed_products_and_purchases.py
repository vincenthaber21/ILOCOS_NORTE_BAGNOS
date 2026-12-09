"""Seed store products and completed purchase transactions for demo members."""

from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from inventory.models import Category, Product, StockTransaction
from members.models import BalanceTransaction, Member
from transactions.models import CreditPayment, CreditPaymentLine, Transaction, TransactionItem

User = get_user_model()
NOTE_TAG = "[mobile demo]"

PRODUCT_CATALOG = [
    ("Beverages", "Drinks and beverages", [
        ("8888888888881", "Coca Cola 1.5L", Decimal("55.00"), 120),
        ("8888888888882", "Sprite 1.5L", Decimal("55.00"), 120),
        ("8888888888883", "Royal 1.5L", Decimal("50.00"), 100),
        ("8888888888884", "Mineral Water 500ml", Decimal("15.00"), 200),
        ("8888888888893", "Coffee 3in1 Pack", Decimal("45.00"), 100),
        ("8888888888894", "Milk Powder 300g", Decimal("180.00"), 40),
    ]),
    ("Snacks", "Chips and snacks", [
        ("8888888888885", "Piattos Cheese", Decimal("25.00"), 150),
        ("8888888888886", "Nova Cheese", Decimal("20.00"), 150),
        ("8888888888887", "Chippy BBQ", Decimal("20.00"), 150),
    ]),
    ("Groceries", "General groceries", [
        ("8888888888888", "Rice 5kg", Decimal("250.00"), 50),
        ("8888888888889", "Sugar 1kg", Decimal("60.00"), 80),
        ("8888888888890", "Cooking Oil 1L", Decimal("120.00"), 60),
        ("8888888888891", "Instant Noodles", Decimal("12.00"), 300),
        ("8888888888892", "Canned Sardines", Decimal("35.00"), 100),
        ("8888888888895", "Bread Loaf", Decimal("45.00"), 80),
    ]),
]


class Command(BaseCommand):
    help = (
        "Create store products and paid purchase transactions "
        "for the two available member accounts."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Rebuild demo purchases even if they already exist.",
        )

    def handle(self, *args, **options):
        force = bool(options["force"])
        members = list(
            Member.objects.filter(
                username__in=["haber.higo", "vincent.haber"],
                is_active=True,
            ).order_by("id")
        )
        if len(members) < 2:
            members = list(Member.objects.filter(is_active=True).order_by("id")[:2])
        if not members:
            self.stderr.write(self.style.ERROR("No active members found."))
            return

        staff = (
            User.objects.filter(is_staff=True, is_active=True).order_by("id").first()
            or User.objects.filter(is_active=True).order_by("id").first()
        )

        with transaction.atomic():
            products = self._ensure_products()
            for index, member in enumerate(members):
                self._ensure_wallet_balance(member, target=Decimal("5000.00"))
                self._seed_purchases(
                    member,
                    products,
                    member_index=index,
                    staff=staff,
                    force=force,
                )

        self.stdout.write(self.style.SUCCESS("Seeded products / purchases:"))
        self.stdout.write(f"  products: {Product.objects.filter(is_active=True).count()}")
        for member in members:
            member.refresh_from_db()
            txn_count = Transaction.objects.filter(
                member=member,
                notes__startswith=NOTE_TAG,
            ).count()
            self.stdout.write(
                f"  • {member.username}: {txn_count} purchase txn(s), "
                f"wallet ₱{Decimal(member.balance or 0):,.2f}"
            )

    def _ensure_products(self):
        created = 0
        products = []
        for cat_name, cat_desc, rows in PRODUCT_CATALOG:
            category, _ = Category.objects.get_or_create(
                name=cat_name,
                defaults={"description": cat_desc},
            )
            for barcode, name, price, stock in rows:
                product, was_created = Product.objects.get_or_create(
                    barcode=barcode,
                    defaults={
                        "name": name,
                        "description": f"{NOTE_TAG} {name}",
                        "category": category,
                        "price": price,
                        "cost": (price * Decimal("0.70")).quantize(Decimal("0.01")),
                        "stock_quantity": Decimal(stock),
                        "is_active": True,
                    },
                )
                if was_created:
                    created += 1
                else:
                    changed = False
                    if not product.is_active:
                        product.is_active = True
                        changed = True
                    if product.category_id != category.id:
                        product.category = category
                        changed = True
                    if product.stock_quantity < 20:
                        product.stock_quantity = Decimal(stock)
                        changed = True
                    if changed:
                        product.save()
                products.append(product)

        self.stdout.write(
            f"  catalog ready: {len(products)} products "
            f"({created} newly created)"
        )
        return products

    def _ensure_wallet_balance(self, member, *, target):
        member.refresh_from_db()
        current = Decimal(member.balance or 0)
        if current >= target:
            return
        top_up = (target - current).quantize(Decimal("0.01"))
        before = current
        after = current + top_up
        member.balance = after
        member.save(update_fields=["balance", "updated_at"])
        BalanceTransaction.objects.create(
            member=member,
            transaction_type="deposit",
            amount=top_up,
            balance_before=before,
            balance_after=after,
            notes=f"{NOTE_TAG} Wallet top-up for product purchases",
        )
        self.stdout.write(
            f"  + wallet top-up {member.username}: ₱{top_up:,.2f} "
            f"(now ₱{after:,.2f})"
        )

    def _seed_purchases(self, member, products, *, member_index, staff, force):
        existing = Transaction.objects.filter(
            member=member,
            notes__startswith=NOTE_TAG,
        )
        if existing.exists() and not force:
            self.stdout.write(
                f"  skip purchases for {member.username} "
                f"({existing.count()} demo txn(s) already exist)"
            )
            return
        if force:
            # Unlink credit settlements first, then delete demo sales.
            CreditPayment.objects.filter(
                member=member,
                notes__startswith=NOTE_TAG,
            ).delete()
            existing.delete()

        by_barcode = {p.barcode: p for p in products}

        # Each member gets a mix of debit / cash / credit purchases.
        carts = [
            {
                "method": "debit",
                "days_ago": 12,
                "lines": [
                    ("8888888888881", 2),  # Coke
                    ("8888888888885", 3),  # Piattos
                    ("8888888888891", 5),  # Noodles
                ],
            },
            {
                "method": "cash",
                "days_ago": 7,
                "lines": [
                    ("8888888888888", 1),  # Rice
                    ("8888888888889", 2),  # Sugar
                    ("8888888888895", 1),  # Bread
                ],
            },
            {
                "method": "debit",
                "days_ago": 3,
                "lines": [
                    ("8888888888893", 2),  # Coffee
                    ("8888888888884", 4),  # Water
                    ("8888888888887", 2),  # Chippy
                ],
            },
            {
                "method": "credit",
                "days_ago": 2,
                "lines": [
                    ("8888888888890", 1),  # Oil
                    ("8888888888892", 3),  # Sardines
                ],
                "settle": member_index == 0,  # settle first member's utang
            },
        ]

        # Slightly vary second member's last cash-like mix.
        if member_index == 1:
            carts[1]["lines"] = [
                ("8888888888882", 2),
                ("8888888888886", 4),
                ("8888888888894", 1),
            ]

        for cart in carts:
            sale = self._create_sale(
                member=member,
                staff=staff,
                method=cart["method"],
                days_ago=cart["days_ago"],
                lines=[
                    (by_barcode[barcode], qty)
                    for barcode, qty in cart["lines"]
                    if barcode in by_barcode
                ],
            )
            if cart.get("settle") and sale.payment_method == "credit":
                self._settle_credit_sale(sale, staff=staff)

    def _create_sale(self, *, member, staff, method, days_ago, lines):
        when = timezone.now() - timedelta(days=days_ago, hours=member.id % 5)
        txn = Transaction.objects.create(
            member=member,
            payment_method=method,
            status="pending",
            notes=f"{NOTE_TAG} {method} purchase",
            processed_by=staff,
            created_at=when,
        )

        for product, qty in lines:
            qty = Decimal(qty)
            before = Decimal(product.stock_quantity or 0)
            TransactionItem.objects.create(
                transaction=txn,
                product=product,
                product_name=product.name,
                product_barcode=product.barcode,
                unit_price=product.price,
                quantity=qty,
                created_at=when,
            )
            after = max(before - qty, Decimal("0.00"))
            product.stock_quantity = after
            product.save(update_fields=["stock_quantity", "updated_at"])
            StockTransaction.objects.create(
                product=product,
                transaction_type="out",
                quantity=qty,
                stock_before=before,
                stock_after=after,
                notes=f"{NOTE_TAG} Sale {txn.transaction_number}",
            )

        txn.calculate_totals()
        total = Decimal(txn.total_amount or 0)

        if method == "debit":
            member.refresh_from_db()
            before = Decimal(member.balance or 0)
            if before < total:
                self._ensure_wallet_balance(member, target=before + total + Decimal("500.00"))
                member.refresh_from_db()
                before = Decimal(member.balance or 0)
            after = before - total
            member.balance = after
            member.save(update_fields=["balance", "updated_at"])
            BalanceTransaction.objects.create(
                member=member,
                transaction_type="deduction",
                amount=total,
                balance_before=before,
                balance_after=after,
                notes=f"{NOTE_TAG} Debit purchase {txn.transaction_number}",
            )
            txn.amount_from_balance = total
            txn.amount_paid = Decimal("0.00")
            txn.status = "completed"
        elif method == "cash":
            txn.amount_paid = total
            txn.amount_from_balance = Decimal("0.00")
            txn.status = "completed"
        else:  # credit / utang
            txn.amount_paid = Decimal("0.00")
            txn.amount_from_balance = Decimal("0.00")
            txn.status = "completed"

        txn.created_at = when
        txn.save()
        if hasattr(member, "last_transaction"):
            # Keep member activity stamp fresh for mobile settings/home.
            try:
                Member.objects.filter(pk=member.pk).update(last_transaction=when)
            except Exception:
                pass

        self.stdout.write(
            f"  + {method} sale {txn.transaction_number} "
            f"for {member.username}: ₱{total:,.2f} "
            f"({txn.items.count()} item(s))"
        )
        return txn

    def _settle_credit_sale(self, sale, *, staff):
        sale.refresh_from_db()
        if sale.credit_settled_at:
            return
        total = Decimal(sale.total_amount or 0)
        if total <= 0:
            return

        payment = CreditPayment.objects.create(
            member=sale.member,
            amount_paid=total,
            interest_amount=Decimal("0.00"),
            payment_method="cash",
            performed_by=staff,
            notes=f"{NOTE_TAG} Settled utang for {sale.transaction_number}",
        )
        now = timezone.now()
        for item in sale.items.all():
            line_amount = (item.vat_amount + item.vatable_sale).quantize(Decimal("0.01"))
            if line_amount <= 0:
                line_amount = Decimal(item.total_price or 0)
            CreditPaymentLine.objects.create(
                payment=payment,
                item=item,
                amount_applied=line_amount,
            )
            item.credit_settled_at = now
            item.credit_payment = payment
            item.credit_amount_paid = line_amount
            item.save(
                update_fields=[
                    "credit_settled_at",
                    "credit_payment",
                    "credit_amount_paid",
                ]
            )

        sale.credit_settled_at = now
        sale.credit_payment = payment
        sale.save(update_fields=["credit_settled_at", "credit_payment", "updated_at"])
        self.stdout.write(
            f"  + credit payment {payment.settlement_number} "
            f"settled {sale.transaction_number} ₱{total:,.2f}"
        )
