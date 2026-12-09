"""Seed loans, savings, and share capital for the two available member accounts."""

from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from loans import models as loan_models
from loans import services as loan_services
from loans.member_views import ensure_member_user
from members.models import Member
from savings import models as savings_models
from savings import services as savings_services
from share_capital import models as share_models
from share_capital import services as share_services

User = get_user_model()
NOTE_TAG = "[mobile demo]"


class Command(BaseCommand):
    help = (
        "Create demo loans, savings accounts, and share capital "
        "for the two available member accounts (haber.higo, vincent.haber), "
        "including loan payments and savings interest credits."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--force",
            action="store_true",
            help="Rebuild demo rows even if matching notes/products already exist.",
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
            # Fall back to the first two active members if usernames differ.
            members = list(Member.objects.filter(is_active=True).order_by("id")[:2])
        if len(members) < 2:
            self.stderr.write(
                self.style.ERROR(
                    "Need at least two active members. Found "
                    f"{len(members)}."
                )
            )
            return

        collector = self._collector_user()

        with transaction.atomic():
            savings_products = self._ensure_savings_products()
            loan_products = self._ensure_loan_products()
            share_product = self._ensure_share_product()

            for index, member in enumerate(members):
                loan_user = ensure_member_user(member)
                self._seed_savings(member, savings_products, force=force)
                self._seed_share_capital(member, share_product, force=force)
                self._seed_loans(
                    member,
                    loan_user,
                    loan_products,
                    member_index=index,
                    force=force,
                    collector=collector,
                )

        self.stdout.write(self.style.SUCCESS("Seeded loans / savings / share capital:"))
        for member in members:
            sav_qs = savings_models.MemberSavingsAccount.objects.filter(member=member)
            interest_count = savings_models.SavingsTransaction.objects.filter(
                account__member=member,
                transaction_type=savings_models.SavingsTransaction.TxnType.INTEREST,
            ).count()
            loan_user = member.user
            loan_qs = (
                loan_models.LoanApplication.objects.filter(member=loan_user)
                if loan_user
                else loan_models.LoanApplication.objects.none()
            )
            payment_count = loan_models.Payment.objects.filter(
                application__member=loan_user
            ).count() if loan_user else 0
            self.stdout.write(
                f"  • {member.username} ({member.full_name}): "
                f"{sav_qs.count()} savings acct(s), {interest_count} interest txn(s), "
                f"{loan_qs.count()} loan(s), {payment_count} payment(s), "
                f"share capital ₱{Decimal(member.share_capital or 0):,.2f}"
            )

    def _collector_user(self):
        staff = User.objects.filter(is_staff=True, is_active=True).order_by("id").first()
        if staff:
            return staff
        return User.objects.filter(is_active=True).order_by("id").first()

    def _ensure_savings_products(self):
        regular, _ = savings_models.SavingsProduct.objects.get_or_create(
            code="regular-savings",
            defaults={
                "name": "Regular Savings",
                "product_type": savings_models.SavingsProduct.ProductType.REGULAR,
                "description": "Everyday savings with monthly interest.",
                "interest_rate": Decimal("5.000"),
                "compounding": savings_models.SavingsProduct.Compounding.MONTHLY,
                "min_opening_deposit": Decimal("100.00"),
                "min_maintaining_balance": Decimal("100.00"),
                "allows_withdrawal": True,
                "is_active": True,
            },
        )
        special, _ = savings_models.SavingsProduct.objects.get_or_create(
            code="special-savings",
            defaults={
                "name": "Special Savings",
                "product_type": savings_models.SavingsProduct.ProductType.SPECIAL,
                "description": "Goal-based special savings account.",
                "interest_rate": Decimal("3.500"),
                "compounding": savings_models.SavingsProduct.Compounding.QUARTERLY,
                "min_opening_deposit": Decimal("500.00"),
                "min_maintaining_balance": Decimal("200.00"),
                "allows_withdrawal": True,
                "is_active": True,
            },
        )
        return [regular, special]

    def _ensure_loan_products(self):
        salary, _ = loan_models.LoanProduct.objects.get_or_create(
            name="Salary Loan",
            defaults={
                "description": "Short-term salary loan for members.",
                "interest_rate": Decimal("0.015"),
                "interest_start_month": 1,
                "min_amount": Decimal("5000.00"),
                "max_amount": Decimal("100000.00"),
                "term_months": 12,
                "requires_collateral": False,
                "requires_insurance": False,
            },
        )
        emergency, _ = loan_models.LoanProduct.objects.get_or_create(
            name="Emergency Loan",
            defaults={
                "description": "Emergency cash loan with shorter term.",
                "interest_rate": Decimal("0.020"),
                "interest_start_month": 1,
                "min_amount": Decimal("2000.00"),
                "max_amount": Decimal("50000.00"),
                "term_months": 6,
                "requires_collateral": False,
                "requires_insurance": False,
            },
        )
        return [salary, emergency]

    def _ensure_share_product(self):
        product = share_models.active_share_capital_product()
        if product:
            return product
        return share_models.ShareCapitalProduct.objects.create(
            name="Common Share Capital",
            code="common-share",
            description="Paid-up common shares for cooperative members.",
            par_value=Decimal("100.00"),
            min_shares=1,
            max_shares=0,
            min_contribution=Decimal("0.00"),
            dividend_rate=Decimal("5.000"),
            allows_withdrawal=False,
            required_for_membership=True,
            is_active=True,
        )

    def _seed_savings(self, member, products, *, force):
        for product, opening in zip(
            products,
            (Decimal("3500.00"), Decimal("1500.00")),
        ):
            existing = (
                savings_models.MemberSavingsAccount.objects.filter(
                    member=member,
                    product=product,
                )
                .exclude(status=savings_models.MemberSavingsAccount.Status.CLOSED)
                .first()
            )
            if existing and not force:
                self.stdout.write(
                    f"  skip savings {product.code} for {member.username} "
                    f"(already {existing.account_number})"
                )
                self._seed_savings_interest(existing)
                continue
            if existing and force:
                existing.status = savings_models.MemberSavingsAccount.Status.CLOSED
                existing.closed_at = timezone.now()
                existing.notes = f"{existing.notes}\nclosed for reseed".strip()
                existing.save(update_fields=["status", "closed_at", "notes", "updated_at"])

            # Opening after a closed account is blocked — create row directly when forced.
            if force and savings_services.member_has_closed_savings(member):
                account = savings_models.MemberSavingsAccount.objects.create(
                    member=member,
                    product=product,
                    balance=Decimal("0.00"),
                    status=savings_models.MemberSavingsAccount.Status.ACTIVE,
                    opened_at=timezone.now() - timedelta(days=90),
                    notes=f"{NOTE_TAG} reseeding after force",
                )
                savings_services.deposit(
                    account=account,
                    amount=opening,
                    notes=f"{NOTE_TAG} Opening / top-up",
                )
            else:
                account = savings_services.open_account(
                    member=member,
                    product=product,
                    opening_amount=opening,
                    notes=f"{NOTE_TAG} Opening deposit",
                    opening_date=(timezone.now() - timedelta(days=90)).date(),
                )
                savings_services.deposit(
                    account=account,
                    amount=Decimal("750.00"),
                    notes=f"{NOTE_TAG} Additional deposit",
                )
            account.refresh_from_db()
            self._seed_savings_interest(account)
            account.refresh_from_db()
            self.stdout.write(
                f"  + savings {account.account_number} "
                f"({product.name}) ₱{account.balance:,.2f}"
            )

    def _seed_savings_interest(self, account):
        """Credit monthly interest already due on an opened demo savings account."""
        has_interest = savings_models.SavingsTransaction.objects.filter(
            account=account,
            transaction_type=savings_models.SavingsTransaction.TxnType.INTEREST,
        ).exists()
        if has_interest:
            self.stdout.write(
                f"  skip interest for {account.account_number} (already credited)"
            )
            return

        # Ensure the account looks old enough for a few monthly credits.
        if account.opened_at and account.opened_at > timezone.now() - timedelta(days=60):
            account.opened_at = timezone.now() - timedelta(days=90)
            account.save(update_fields=["opened_at", "updated_at"])

        try:
            posted = savings_services.credit_due_interest(account=account)
        except ValidationError as exc:
            self.stdout.write(
                self.style.WARNING(
                    f"  ! interest not credited for {account.account_number}: {exc}"
                )
            )
            return

        total = sum((txn.amount for txn in posted), Decimal("0.00"))
        account.refresh_from_db()
        self.stdout.write(
            f"  + interest {account.account_number}: "
            f"{len(posted)} month(s) ₱{total:,.2f} "
            f"(balance now ₱{account.balance:,.2f})"
        )

    def _seed_share_capital(self, member, product, *, force):
        member.refresh_from_db()
        if Decimal(member.share_capital or 0) > 0 and not force:
            self.stdout.write(
                f"  skip share capital for {member.username} "
                f"(already ₱{Decimal(member.share_capital):,.2f})"
            )
            return

        if force and Decimal(member.share_capital or 0) > 0:
            # Reset via ledger only if product allows withdrawal; otherwise overwrite balance.
            member.share_capital = Decimal("0.00")
            member.save(update_fields=["share_capital", "updated_at"])
            member.share_capital_transactions.all().delete()

        share_services.post_deposit(
            member=member,
            amount=Decimal("5000.00"),
            notes=f"{NOTE_TAG} Opening paid-up shares",
            product=product,
        )
        share_services.post_deposit(
            member=member,
            amount=Decimal("1500.00"),
            notes=f"{NOTE_TAG} Additional share contribution",
            product=product,
        )
        member.refresh_from_db()
        self.stdout.write(
            f"  + share capital for {member.username}: "
            f"₱{Decimal(member.share_capital):,.2f}"
        )

    def _seed_loans(self, member, loan_user, products, *, member_index, force, collector):
        existing = loan_models.LoanApplication.objects.filter(
            member=loan_user,
            purpose__startswith=NOTE_TAG,
        )
        if existing.exists() and not force:
            self.stdout.write(
                f"  skip loans for {member.username} "
                f"({existing.count()} demo loan(s) already exist)"
            )
            for app in existing.filter(status=loan_models.LoanApplication.Status.ACTIVE):
                self._seed_loan_payments(app, collector=collector)
            return
        if force:
            existing.delete()

        active_product = products[member_index % len(products)]
        pending_product = products[(member_index + 1) % len(products)]

        active_amount = Decimal("25000.00") if member_index == 0 else Decimal("18000.00")
        pending_amount = Decimal("10000.00") if member_index == 0 else Decimal("12000.00")

        active = self._create_active_loan(
            loan_user=loan_user,
            product=active_product,
            amount=active_amount,
            purpose=f"{NOTE_TAG} Active {active_product.name} for {member.full_name}",
            collector=collector,
        )
        pending = self._create_pending_loan(
            loan_user=loan_user,
            product=pending_product,
            amount=pending_amount,
            purpose=f"{NOTE_TAG} In-process {pending_product.name} for {member.full_name}",
        )
        self.stdout.write(
            f"  + loan ACTIVE {active.id} ₱{active.amount_requested:,.2f} "
            f"({active_product.name})"
        )
        self.stdout.write(
            f"  + loan PENDING {pending.id} ₱{pending.amount_requested:,.2f} "
            f"({pending_product.name}) status={pending.status}"
        )

    def _seed_loan_payments(self, application, *, collector):
        """Record two installment payments (with period interest) on an active loan."""
        if application.payments.exists():
            self.stdout.write(
                f"  skip payments for loan {application.id} "
                f"({application.payments.count()} already recorded)"
            )
            return

        installments = list(
            application.amortization_schedules.filter(is_paid=False).order_by(
                "installment_number"
            )[:2]
        )
        if not installments:
            loan_services.ensure_monthly_repayment_schedule(application)
            application = loan_models.LoanApplication.objects.get(pk=application.pk)
            installments = list(
                application.amortization_schedules.filter(is_paid=False).order_by(
                    "installment_number"
                )[:2]
            )
        if not installments:
            self.stdout.write(
                self.style.WARNING(
                    f"  ! no schedule installments for loan {application.id}"
                )
            )
            return

        disbursed_at = timezone.now() - timedelta(days=45)
        try:
            disbursed_at = application.disbursement.disbursement_date or disbursed_at
        except loan_models.Disbursement.DoesNotExist:
            pass

        cursor_from = timezone.localdate(disbursed_at)
        for idx, installment in enumerate(installments, start=1):
            pay_date = disbursed_at + timedelta(days=30 * idx)
            usable_to = timezone.localdate(pay_date)
            usable_days = max((usable_to - cursor_from).days, 1)
            payment = loan_services.record_payment(
                application,
                amount=installment.total_due,
                collected_by=collector,
                payment_method=loan_models.Payment.Method.CASH,
                remarks=f"{NOTE_TAG} Installment #{installment.installment_number} payment",
                payment_date=pay_date,
                usable_from=cursor_from,
                usable_to=usable_to,
                usable_days=usable_days,
            )
            interest = Decimal(payment.period_interest or 0)
            self.stdout.write(
                f"  + payment loan {application.id} "
                f"inst #{installment.installment_number} "
                f"₱{payment.amount_paid:,.2f}"
                + (f" (+₱{interest:,.2f} interest)" if interest else "")
            )
            cursor_from = usable_to
            application = loan_models.LoanApplication.objects.get(pk=application.pk)

    def _advance_to_approved(self, application):
        application.submit()
        application.save(update_fields=["status", "submitted_at"])
        application.begin_verification()
        application.save(update_fields=["status"])
        application.complete_verification(True)
        application.save(update_fields=["status"])
        application.submit_for_committee()
        application.save(update_fields=["status"])
        application.approve()
        application.save(update_fields=["status"])

    def _create_active_loan(self, *, loan_user, product, amount, purpose, collector):
        application = loan_models.LoanApplication.objects.create(
            member=loan_user,
            loan_product=product,
            amount_requested=amount,
            purpose=purpose,
            term_months=product.term_months,
            interest_rate=product.interest_rate,
            usable_from=timezone.localdate() - timedelta(days=60),
        )
        self._advance_to_approved(application)
        application.sign_documents()
        application.save(update_fields=["status"])

        loan_models.Disbursement.objects.create(
            application=application,
            amount_released=amount,
            transaction_fee=Decimal("0.00"),
            other_deduction_amount=Decimal("0.00"),
            disbursement_method=loan_models.Disbursement.Method.CASH,
            reference_number=f"DEMO-{str(application.id)[:8].upper()}",
            disbursement_date=timezone.now() - timedelta(days=45),
        )
        application.disburse()
        application.save(update_fields=["status"])
        loan_services.ensure_monthly_repayment_schedule(application)
        application = loan_models.LoanApplication.objects.get(pk=application.pk)
        self._seed_loan_payments(application, collector=collector)
        return loan_models.LoanApplication.objects.get(pk=application.pk)

    def _create_pending_loan(self, *, loan_user, product, amount, purpose):
        application = loan_models.LoanApplication.objects.create(
            member=loan_user,
            loan_product=product,
            amount_requested=amount,
            purpose=purpose,
            term_months=product.term_months,
            interest_rate=product.interest_rate,
            usable_from=timezone.localdate(),
        )
        application.submit()
        application.save(update_fields=["status", "submitted_at"])
        application.begin_verification()
        application.save(update_fields=["status"])
        return application
