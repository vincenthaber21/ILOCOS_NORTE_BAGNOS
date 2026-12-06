"""
Bulk export / import of all registered Django admin datasets.

Produces a ZIP of CSV (or XLSX) files — one per model — plus a media/ folder
for logos and product images, and can re-import them in FK-safe order.
"""

from __future__ import annotations

import hashlib
import io
import json
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Iterable

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from import_export.formats.base_formats import CSV, XLSX
from import_export.results import RowResult

# Bump when ZIP layout / restore rules change.
BACKUP_FORMAT_VERSION = 2


@dataclass(frozen=True)
class Dataset:
    key: str
    label: str
    group: str
    resource_factory: Callable
    importable: bool = True


def _get_datasets() -> list[Dataset]:
    """
    Ordered for import (parents before children).
    Lazy imports avoid circular app loading at module import time.
    """
    from admin_panel.resources import (
        KioskConfigResource,
        KioskSessionConfigResource,
        PrinterSettingsResource,
        ReportScheduleConfigResource,
        SentDailyReportResource,
        StoreProfileResource,
    )
    from ingestion.resources import IngestedRowResource
    from inventory.resources import (
        CategoryResource,
        GiveawayProductResource,
        ProductDiscountGroupResource,
        ProductDiscountResource,
        ProductResource,
        ProductSaleUnitResource,
        ProductStockBatchResource,
        ProductStockHistoryResource,
        StockTransactionResource,
        TaxRateResource,
    )
    from loans.resources import (
        AmortizationScheduleResource,
        CollateralResource,
        CommitteeReviewResource,
        CreditInvestigationResource,
        DelinquencyRecordResource,
        DisbursementResource,
        EligibilityVerificationResource,
        InsuranceEnrollmentResource,
        LoanApplicationAuditLogResource,
        LoanApplicationResource,
        LoanCommitteeVoteResource,
        LoanDocumentationResource,
        LoanInquiryResource,
        LoanProductResource,
        LoanSettlementResource,
        LoanSettingsResource,
        LumpSumPayoffResource,
        NotificationLogResource,
        PaymentOptionResource,
        PaymentResource,
        RequiredDocumentResource,
        SubmittedDocumentResource,
    )
    from members.resources import (
        BalanceTransactionResource,
        CardBalanceRefillResource,
        ConcessionDiscountPolicyResource,
        DeletedMemberResource,
        MemberEditHistoryResource,
        MemberResource,
        MemberStatusResource,
        MemberTypeResource,
        PWDProfileResource,
        RoleResource,
        SegmentProductGroupDiscountResource,
        SeniorCitizenProfileResource,
        ShareCapitalTransactionResource,
    )
    from mobile_api.resources import (
        FundTransferOTPResource,
        MemberQRCodeResource,
        QRFeatureSettingsResource,
    )
    from palay_trade.resources import (
        PalayCreditSettingsResource,
        PalayTradeProductResource,
        PalayTradeResource,
        PalayVarietyResource,
    )
    from savings.resources import (
        MemberSavingsAccountResource,
        SavingsProductResource,
        SavingsTransactionResource,
    )
    from share_capital.resources import ShareCapitalProductResource
    from transactions.resources import (
        CreditPaymentLineResource,
        CreditPaymentResource,
        RefundReasonResource,
        RefundReturnWindowResource,
        TransactionItemResource,
        TransactionResource,
        WalkInCustomerProductDiscountResource,
        WalkInCustomerResource,
    )

    return [
        # ── Store / kiosk config (logo path + settings) ───────────────
        Dataset('admin_storeprofile', 'Store profile (logo)', 'Store & kiosk', StoreProfileResource),
        Dataset('admin_kioskconfig', 'Kiosk config', 'Store & kiosk', KioskConfigResource),
        Dataset(
            'admin_kiosksessionconfig',
            'Kiosk session config',
            'Store & kiosk',
            KioskSessionConfigResource,
        ),
        Dataset('admin_printersettings', 'Printer settings', 'Store & kiosk', PrinterSettingsResource),
        Dataset(
            'admin_reportscheduleconfig',
            'Report schedule config',
            'Store & kiosk',
            ReportScheduleConfigResource,
        ),
        Dataset('admin_sentdailyreport', 'Sent daily reports', 'Store & kiosk', SentDailyReportResource),
        # ── Inventory master ──────────────────────────────────────────
        Dataset('inventory_category', 'Categories', 'Inventory', CategoryResource),
        Dataset('inventory_taxrate', 'Tax rates', 'Inventory', TaxRateResource),
        Dataset(
            'inventory_productdiscountgroup',
            'Product discount groups',
            'Inventory',
            ProductDiscountGroupResource,
        ),
        Dataset('inventory_product', 'Products (incl. image paths)', 'Inventory', ProductResource),
        Dataset(
            'inventory_productsaleunit',
            'Product sale units',
            'Inventory',
            ProductSaleUnitResource,
        ),
        Dataset(
            'inventory_productstockbatch',
            'Product stock batches',
            'Inventory',
            ProductStockBatchResource,
        ),
        Dataset(
            'inventory_productdiscount',
            'Product discounts',
            'Inventory',
            ProductDiscountResource,
        ),
        Dataset(
            'inventory_giveawayproduct',
            'Giveaway products',
            'Inventory',
            GiveawayProductResource,
        ),
        Dataset(
            'inventory_stocktransaction',
            'Stock transactions',
            'Inventory',
            StockTransactionResource,
        ),
        Dataset(
            'inventory_productstockhistory',
            'Product stock history',
            'Inventory',
            ProductStockHistoryResource,
        ),
        # ── Members master ────────────────────────────────────────────
        Dataset('members_role', 'Roles', 'Members', RoleResource),
        Dataset('members_memberstatus', 'Member statuses', 'Members', MemberStatusResource),
        Dataset('members_membertype', 'Member types', 'Members', MemberTypeResource),
        Dataset('members_member', 'Members', 'Members', MemberResource),
        Dataset(
            'members_seniorcitizenprofile',
            'Senior citizen profiles',
            'Members',
            SeniorCitizenProfileResource,
        ),
        Dataset('members_pwdprofile', 'PWD profiles', 'Members', PWDProfileResource),
        Dataset(
            'members_segmentproductgroupdiscount',
            'Segment product discounts',
            'Members',
            SegmentProductGroupDiscountResource,
        ),
        Dataset(
            'members_concessiondiscountpolicy',
            'Concession discount policies',
            'Members',
            ConcessionDiscountPolicyResource,
        ),
        Dataset(
            'members_balancetransaction',
            'Balance transactions',
            'Members',
            BalanceTransactionResource,
        ),
        Dataset(
            'members_sharecapitaltransaction',
            'Share capital transactions',
            'Members',
            ShareCapitalTransactionResource,
        ),
        Dataset(
            'members_cardbalancerefill',
            'Card balance refills',
            'Members',
            CardBalanceRefillResource,
        ),
        Dataset(
            'members_deletedmember',
            'Deleted members',
            'Members',
            DeletedMemberResource,
        ),
        Dataset(
            'members_memberedithistory',
            'Member edit history',
            'Members',
            MemberEditHistoryResource,
        ),
        # ── Sales / purchases / revenue ───────────────────────────────
        Dataset(
            'transactions_walkincustomer',
            'Walk-in customers',
            'Sales & revenue',
            WalkInCustomerResource,
        ),
        Dataset(
            'transactions_walkincustomerproductdiscount',
            'Walk-in product discounts',
            'Sales & revenue',
            WalkInCustomerProductDiscountResource,
        ),
        Dataset(
            'transactions_creditpayment',
            'Credit payments (utang settlements)',
            'Sales & revenue',
            CreditPaymentResource,
        ),
        Dataset(
            'transactions_transaction',
            'Transactions (purchases / revenue)',
            'Sales & revenue',
            TransactionResource,
        ),
        Dataset(
            'transactions_transactionitem',
            'Transaction line items',
            'Sales & revenue',
            TransactionItemResource,
        ),
        Dataset(
            'transactions_creditpaymentline',
            'Credit payment lines',
            'Sales & revenue',
            CreditPaymentLineResource,
        ),
        Dataset(
            'transactions_refundreason',
            'Refund reasons',
            'Sales & revenue',
            RefundReasonResource,
        ),
        Dataset(
            'transactions_refundreturnwindow',
            'Refund return windows',
            'Sales & revenue',
            RefundReturnWindowResource,
        ),
        # ── Share capital product templates ───────────────────────────
        Dataset(
            'share_capital_product',
            'Share capital products',
            'Share capital',
            ShareCapitalProductResource,
        ),
        # ── Savings ───────────────────────────────────────────────────
        Dataset('savings_product', 'Savings products', 'Savings', SavingsProductResource),
        Dataset(
            'savings_membersavingsaccount',
            'Member savings accounts',
            'Savings',
            MemberSavingsAccountResource,
        ),
        Dataset(
            'savings_transaction',
            'Savings transactions',
            'Savings',
            SavingsTransactionResource,
        ),
        # ── Palay trade ───────────────────────────────────────────────
        Dataset('palay_variety', 'Palay varieties', 'Palay trade', PalayVarietyResource),
        Dataset(
            'palay_tradeproduct',
            'Palay trade products',
            'Palay trade',
            PalayTradeProductResource,
        ),
        Dataset(
            'palay_creditsettings',
            'Palay credit settings',
            'Palay trade',
            PalayCreditSettingsResource,
        ),
        Dataset('palay_trade', 'Palay trades', 'Palay trade', PalayTradeResource),
        # ── Loans ─────────────────────────────────────────────────────
        Dataset('loans_settings', 'Loan settings', 'Loans', LoanSettingsResource),
        Dataset('loans_product', 'Loan products', 'Loans', LoanProductResource),
        Dataset(
            'loans_requireddocument',
            'Required loan documents',
            'Loans',
            RequiredDocumentResource,
        ),
        Dataset('loans_inquiry', 'Loan inquiries', 'Loans', LoanInquiryResource),
        Dataset('loans_application', 'Loan applications', 'Loans', LoanApplicationResource),
        Dataset(
            'loans_submitteddocument',
            'Submitted loan documents',
            'Loans',
            SubmittedDocumentResource,
        ),
        Dataset(
            'loans_eligibility',
            'Eligibility verifications',
            'Loans',
            EligibilityVerificationResource,
        ),
        Dataset(
            'loans_creditinvestigation',
            'Credit investigations',
            'Loans',
            CreditInvestigationResource,
        ),
        Dataset(
            'loans_committeereview',
            'Committee reviews',
            'Loans',
            CommitteeReviewResource,
        ),
        Dataset(
            'loans_committeevote',
            'Committee votes',
            'Loans',
            LoanCommitteeVoteResource,
        ),
        Dataset(
            'loans_insurance',
            'Insurance enrollments',
            'Loans',
            InsuranceEnrollmentResource,
        ),
        Dataset(
            'loans_documentation',
            'Loan documentation',
            'Loans',
            LoanDocumentationResource,
        ),
        Dataset('loans_disbursement', 'Disbursements', 'Loans', DisbursementResource),
        Dataset('loans_collateral', 'Collaterals', 'Loans', CollateralResource),
        Dataset('loans_paymentoption', 'Payment options', 'Loans', PaymentOptionResource),
        Dataset(
            'loans_amortization',
            'Amortization schedules',
            'Loans',
            AmortizationScheduleResource,
        ),
        Dataset('loans_lumpsum', 'Lump-sum payoffs', 'Loans', LumpSumPayoffResource),
        Dataset('loans_payment', 'Loan payments', 'Loans', PaymentResource),
        Dataset(
            'loans_delinquency',
            'Delinquency records',
            'Loans',
            DelinquencyRecordResource,
        ),
        Dataset('loans_settlement', 'Loan settlements', 'Loans', LoanSettlementResource),
        Dataset(
            'loans_notification',
            'Loan notification logs',
            'Loans',
            NotificationLogResource,
        ),
        Dataset(
            'loans_auditlog',
            'Loan application audit logs',
            'Loans',
            LoanApplicationAuditLogResource,
        ),
        # ── Mobile / QR ───────────────────────────────────────────────
        Dataset(
            'mobile_qrsettings',
            'QR feature settings',
            'Mobile & QR',
            QRFeatureSettingsResource,
        ),
        Dataset('mobile_memberqr', 'Member QR codes', 'Mobile & QR', MemberQRCodeResource),
        Dataset(
            'mobile_fundtransferotp',
            'Fund transfer OTPs',
            'Mobile & QR',
            FundTransferOTPResource,
        ),
        # ── Ingestion ─────────────────────────────────────────────────
        Dataset('ingestion_row', 'Ingested rows', 'Ingestion', IngestedRowResource),
    ]


def get_datasets(keys: Iterable[str] | None = None) -> list[Dataset]:
    all_ds = _get_datasets()
    if keys is None:
        return all_ds
    key_set = set(keys)
    return [d for d in all_ds if d.key in key_set]


def dataset_row_counts(datasets: list[Dataset] | None = None) -> list[dict]:
    rows = []
    for ds in datasets or get_datasets():
        resource = ds.resource_factory()
        model = resource._meta.model
        rows.append(
            {
                'key': ds.key,
                'label': ds.label,
                'group': ds.group,
                'importable': ds.importable,
                'count': model.objects.count(),
            }
        )
    return rows


def _format_for(ext: str):
    ext = (ext or 'csv').lower().lstrip('.')
    if ext == 'xlsx':
        return XLSX()
    return CSV()


def _media_root() -> Path:
    return Path(getattr(settings, 'MEDIA_ROOT', '') or '')


def _pack_media_into_zip(zf: zipfile.ZipFile) -> list[str]:
    """Copy MEDIA_ROOT files into zip under media/. Returns arc names added."""
    root = _media_root()
    packed: list[str] = []
    if not root.is_dir():
        return packed
    for path in root.rglob('*'):
        if not path.is_file():
            continue
        # Skip junk / temp
        if path.name.startswith('.') or path.suffix.lower() in {'.tmp', '.temp'}:
            continue
        rel = path.relative_to(root).as_posix()
        arcname = f'media/{rel}'
        zf.write(path, arcname)
        packed.append(arcname)
    return packed


def _restore_media_from_zip(zf: zipfile.ZipFile, dry_run: bool = False) -> dict:
    """Restore files from media/ entries in the ZIP into MEDIA_ROOT."""
    import shutil

    root = _media_root()
    restored = 0
    skipped = 0
    for name in zf.namelist():
        if not name.startswith('media/') or name.endswith('/'):
            continue
        rel = name[len('media/') :]
        if not rel or '..' in rel.split('/'):
            skipped += 1
            continue
        if dry_run:
            restored += 1
            continue
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        with zf.open(name) as src, open(dest, 'wb') as out:
            shutil.copyfileobj(src, out, length=1024 * 256)
        restored += 1
    return {'restored': restored, 'skipped': skipped}


def _prepare_import_payload(filename: str, raw: bytes):
    """
    ZIP entries are always bytes. tablib CSV expects a text string;
    XLSX expects bytes.
    """
    lower = filename.lower()
    if lower.endswith('.csv'):
        text = raw.decode('utf-8-sig')
        if not text.strip() or text.strip().count('\n') < 1:
            return CSV(), text
        return CSV(), text
    if lower.endswith('.xlsx'):
        return XLSX(), raw
    raise ValueError(f'Unsupported import file type: {filename}')


def _collect_import_errors(result, limit: int = 8) -> list[str]:
    msgs: list[str] = []
    for row in list(getattr(result, 'invalid_rows', []) or [])[:limit]:
        msgs.append(f'Row {getattr(row, "number", "?")}: {row.error}')
    row_errors = getattr(result, 'row_errors', None)
    try:
        items = row_errors() if callable(row_errors) else (row_errors or [])
    except Exception:
        items = []
    for item in list(items)[:limit]:
        # django-import-export returns (row_number, [Error, ...]) tuples.
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            row_no, errors = item[0], item[1]
            err_txt = '; '.join(
                str(getattr(e, 'error', e)) for e in (errors or [])
            )
            msgs.append(f'Row {row_no}: {err_txt}')
        else:
            msgs.append(str(item))
    for err in list(getattr(result, 'base_errors', []) or [])[:limit]:
        msgs.append(str(getattr(err, 'error', err)))
    return msgs


def _is_blank_value(value) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip() == '':
        return True
    return False


def _sanitize_import_row(resource, row: dict) -> None:
    """
    Normalize blank CSV/XLSX cells for MySQL-safe restores.

    - Nullable / FK / date / numeric blanks → None
    - Non-null Char/Text/Slug blanks → '' (MySQL rejects NULL on NOT NULL text)
    """
    model = getattr(resource._meta, 'model', None)
    if model is None:
        return
    for field in model._meta.get_fields():
        if not getattr(field, 'concrete', False) or field.many_to_many:
            continue
        name = field.name
        if name not in row and getattr(field, 'attname', None) not in row:
            continue
        key = name if name in row else field.attname
        if not _is_blank_value(row.get(key)):
            continue
        internal = getattr(field, 'get_internal_type', lambda: '')()
        if internal in {
            'ForeignKey',
            'OneToOneField',
            'FileField',
            'ImageField',
            'DateField',
            'DateTimeField',
            'TimeField',
            'UUIDField',
            'IntegerField',
            'BigIntegerField',
            'SmallIntegerField',
            'PositiveIntegerField',
            'PositiveSmallIntegerField',
            'DecimalField',
            'FloatField',
            'BooleanField',
            'NullBooleanField',
        }:
            row[key] = None
        elif getattr(field, 'null', False):
            row[key] = None
        elif internal in {'CharField', 'TextField', 'SlugField', 'EmailField', 'URLField'}:
            # Critical for XLSX: empty cells arrive as None, but DB columns are NOT NULL.
            row[key] = ''
        else:
            row[key] = '' if not getattr(field, 'null', False) else None


def _drop_blank_dataset_rows(dataset):
    """Remove fully-empty rows (common in Excel exports)."""
    if dataset is None or not getattr(dataset, 'height', 0):
        return dataset
    headers = list(dataset.headers or [])
    keep = []
    for row in dataset.dict:
        if any(not _is_blank_value(row.get(h)) for h in headers):
            keep.append([row.get(h) for h in headers])
    # Rebuild in place via tablib API.
    dataset.wipe()
    dataset.headers = headers
    for values in keep:
        dataset.append(values)
    return dataset


class _StringKeyCachedInstanceLoader:
    """
    Cached instance loader that stringifies lookup keys.

    django-import-export's CachedInstanceLoader stores UUID model PKs as
    uuid.UUID but cleans CSV values as str, so lookups miss and every row is
    treated as an insert → Duplicate entry for key PRIMARY.
    """

    def __init__(self, resource, dataset):
        from import_export.instance_loaders import ModelInstanceLoader

        self.resource = resource
        self.dataset = dataset
        self._fallback = ModelInstanceLoader(resource, dataset)
        pk_field_name = resource.get_import_id_fields()[0]
        self.pk_field = resource.fields[pk_field_name]
        self.all_instances = {}
        if dataset.dict and self.pk_field.column_name in dataset.dict[0]:
            ids = [self.pk_field.clean(row) for row in dataset.dict]
            ids = [i for i in ids if i not in (None, '')]
            if ids:
                qs = self._fallback.get_queryset().filter(
                    **{'%s__in' % self.pk_field.attribute: ids}
                )
                self.all_instances = {
                    str(self.pk_field.get_value(instance)): instance for instance in qs
                }

    def get_instance(self, row):
        if not self.all_instances:
            return self._fallback.get_instance(row)
        key = self.pk_field.clean(row)
        if key in (None, ''):
            return None
        return self.all_instances.get(str(key))


def _prepare_fast_resource(resource):
    """
    Tune a django-import-export resource for backup restore speed.

    - native dry_run (no write-then-rollback)
    - skip expensive per-row diffs / HTML reports
    - disable model.full_clean
    - UUID-safe cached instance loader
    - no use_bulk: CSVs include PK fields and bulk_update rejects those,
      which forced a slow double-pass (fail then retry)
    - sanitize empty CSV cells before each row import
    """
    meta = resource._meta
    meta.skip_unchanged = False
    meta.report_skipped = False
    meta.skip_diff = True
    meta.skip_html_diff = True
    meta.store_instance = False
    meta.store_row_values = False
    meta.clean_model_instances = False
    meta.use_transactions = False
    meta.use_bulk = False
    meta.instance_loader_class = _StringKeyCachedInstanceLoader

    # Preserve the class implementation (subclass hooks still run).
    cls_before = type(resource).before_import_row

    def before_import_row(row, **kwargs):
        _sanitize_import_row(resource, row)
        return cls_before(resource, row, **kwargs)

    resource.before_import_row = before_import_row
    return resource


def _import_dataset_fast(resource, dataset, *, dry_run: bool):
    """Import one tablib dataset with fast-restore settings."""
    _drop_blank_dataset_rows(dataset)
    _prepare_fast_resource(resource)
    return resource.import_data(
        dataset,
        dry_run=dry_run,
        raise_errors=False,
        use_transactions=False,
        collect_failed_rows=True,
    )


def _validate_dataset_light(resource, dataset) -> dict:
    """
    Fast dry-run helper: confirm the file parses and required id columns exist.

    Does not run per-row ORM simulation (that was taking minutes on full backups).
    """
    row_count = dataset.height if hasattr(dataset, 'height') else len(dataset)
    headers = [str(h).strip() for h in (dataset.headers or [])]
    header_set = {h.lower() for h in headers if h}
    missing = []
    for field_name in resource.get_import_id_fields():
        # Field may be declared as resource field with column_name alias.
        field = resource.fields.get(field_name)
        candidates = {field_name.lower()}
        if field is not None:
            col = getattr(field, 'column_name', None) or field_name
            candidates.add(str(col).lower())
        if not (candidates & header_set):
            missing.append(field_name)

    if missing:
        return {
            'ok': False,
            'message': 'Missing import id column(s): {}.'.format(', '.join(missing)),
            'totals': {
                'new': 0,
                'update': 0,
                'skip': 0,
                'error': 1,
                'delete': 0,
            },
        }

    return {
        'ok': True,
        'message': 'Dry-run OK — {} row(s) ready to import (quick validate).'.format(
            row_count
        ),
        'totals': {
            'new': row_count,
            'update': 0,
            'skip': 0,
            'error': 0,
            'delete': 0,
        },
    }


def _clean_export_dataset(dataset):
    """Drop blank rows and normalize empty cells for import-ready CSVs."""
    _drop_blank_dataset_rows(dataset)
    if not getattr(dataset, 'height', 0):
        return dataset
    headers = list(dataset.headers or [])
    cleaned_rows = []
    for row in dataset.dict:
        cleaned = {}
        for h in headers:
            val = row.get(h)
            if _is_blank_value(val):
                cleaned[h] = ''
            elif isinstance(val, str):
                cleaned[h] = val.strip()
            else:
                cleaned[h] = val
        cleaned_rows.append([cleaned.get(h, '') for h in headers])
    dataset.wipe()
    dataset.headers = headers
    for values in cleaned_rows:
        dataset.append(values)
    return dataset


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read_manifest(zf: zipfile.ZipFile) -> dict | None:
    if 'manifest.json' not in zf.namelist():
        return None
    try:
        return json.loads(zf.read('manifest.json').decode('utf-8'))
    except Exception:
        return None


def _clear_selected_tables(keys: Iterable[str]) -> list[dict]:
    """
    Delete rows from selected importable tables in reverse FK order
    (children before parents) for a clean restore.
    """
    results: list[dict] = []
    for ds in reversed(get_datasets(keys)):
        if not ds.importable:
            continue
        model = ds.resource_factory()._meta.model
        try:
            deleted, _details = model.objects.all().delete()
            results.append(
                {
                    'key': ds.key,
                    'label': ds.label,
                    'status': 'cleared',
                    'message': f'Cleared {deleted} row(s) before import.',
                    'totals': {'delete': deleted},
                }
            )
        except Exception as exc:
            results.append(
                {
                    'key': ds.key,
                    'label': ds.label,
                    'status': 'error',
                    'message': f'Could not clear table: {exc}',
                    'totals': {},
                }
            )
    return results


def build_export_zip(
    keys: Iterable[str] | None = None,
    file_format: str = 'csv',
    include_media: bool = True,
) -> tuple[bytes, str]:
    """
    Build a clean, import-ready ZIP:
    one data file per selected dataset + manifest.json + optional media/.
    Blank rows are removed; each file gets a sha256 checksum in the manifest.
    """
    datasets = get_datasets(keys)
    fmt = _format_for(file_format)
    ext = fmt.get_title()
    buf = io.BytesIO()
    manifest = {
        'backup_format_version': BACKUP_FORMAT_VERSION,
        'exported_at': timezone.now().isoformat(),
        'format': ext,
        'include_media': include_media,
        'clean_export': True,
        'import_ready': True,
        'datasets': [],
        'media_files': [],
    }

    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for ds in datasets:
            resource = ds.resource_factory()
            qs = resource.get_queryset()
            dataset = resource.export(queryset=qs)
            _clean_export_dataset(dataset)
            payload = fmt.export_data(dataset)
            if isinstance(payload, str):
                payload = payload.encode('utf-8')
            filename = f'{ds.key}.{ext}'
            zf.writestr(filename, payload)
            row_count = dataset.height if hasattr(dataset, 'height') else qs.count()
            manifest['datasets'].append(
                {
                    'key': ds.key,
                    'label': ds.label,
                    'group': ds.group,
                    'file': filename,
                    'rows': row_count,
                    'sha256': _sha256_bytes(payload),
                    'importable': ds.importable,
                    'import_id_fields': list(
                        getattr(resource._meta, 'import_id_fields', ()) or ()
                    ),
                }
            )
        if include_media:
            manifest['media_files'] = _pack_media_into_zip(zf)
        zf.writestr(
            'manifest.json',
            json.dumps(manifest, indent=2, ensure_ascii=False),
        )

    stamp = datetime.now().strftime('%Y%m%d_%H%M%S')
    filename = f'coop_kiosk_full_backup_{stamp}.zip'
    return buf.getvalue(), filename


def import_from_zip(
    zip_bytes: bytes,
    keys: Iterable[str] | None = None,
    dry_run: bool = False,
    restore_media: bool = True,
    clear_before_import: bool = False,
) -> list[dict]:
    """
    Import datasets from a ZIP produced by build_export_zip.

    Safety / clean-data behavior:
    - validates manifest when present
    - verifies per-file sha256 when listed in manifest
    - strips blank rows and sanitizes empty cells
    - optional clear_before_import for a clean replace (children deleted first)
    - dry_run = quick validate only (no DB writes)
    """
    selected = {d.key: d for d in get_datasets(keys)}
    results: list[dict] = []

    with zipfile.ZipFile(io.BytesIO(zip_bytes), 'r') as zf:
        names = set(zf.namelist())
        manifest = _read_manifest(zf)
        manifest_files = {
            d.get('file'): d
            for d in (manifest or {}).get('datasets', [])
            if isinstance(d, dict) and d.get('file')
        }

        if manifest is None:
            results.append(
                {
                    'key': '_manifest',
                    'label': 'Backup manifest',
                    'status': 'warning' if dry_run else 'warning',
                    'message': (
                        'No manifest.json found. Continuing, but prefer a ZIP '
                        'exported from this page for a clean restore.'
                    ),
                    'totals': {},
                }
            )
        else:
            results.append(
                {
                    'key': '_manifest',
                    'label': 'Backup manifest',
                    'status': 'dry_run_ok' if dry_run else 'ok',
                    'message': (
                        'Manifest OK — format {}, exported {}, clean_export={}, '
                        '{} dataset(s).'
                    ).format(
                        manifest.get('format', '?'),
                        manifest.get('exported_at', '?'),
                        manifest.get('clean_export', False),
                        len(manifest.get('datasets') or []),
                    ),
                    'totals': {},
                }
            )

        # Clean replace: wipe selected tables first (never during dry-run).
        if clear_before_import and not dry_run:
            clear_results = _clear_selected_tables(selected.keys())
            results.extend(clear_results)
            if any(r['status'] == 'error' for r in clear_results):
                results.append(
                    {
                        'key': '_abort',
                        'label': 'Clean replace',
                        'status': 'error',
                        'message': 'Stopped import because clearing tables failed.',
                        'totals': {},
                    }
                )
                return results
        elif clear_before_import and dry_run:
            results.append(
                {
                    'key': '_clear',
                    'label': 'Clean replace (preview)',
                    'status': 'dry_run_ok',
                    'message': (
                        'Would clear {} selected table(s) before importing '
                        '(children first, then parents).'
                    ).format(len([d for d in selected.values() if d.importable])),
                    'totals': {},
                }
            )

        for ds in get_datasets():
            if ds.key not in selected:
                continue
            if not ds.importable:
                results.append(
                    {
                        'key': ds.key,
                        'label': ds.label,
                        'status': 'skipped',
                        'message': 'Export-only dataset (not imported).',
                        'totals': {},
                    }
                )
                continue

            csv_name = f'{ds.key}.csv'
            xlsx_name = f'{ds.key}.xlsx'
            if csv_name in names:
                filename = csv_name
            elif xlsx_name in names:
                filename = xlsx_name
            else:
                results.append(
                    {
                        'key': ds.key,
                        'label': ds.label,
                        'status': 'missing',
                        'message': f'No {csv_name} or {xlsx_name} in ZIP.',
                        'totals': {},
                    }
                )
                continue

            raw = zf.read(filename)

            # Integrity check against manifest checksum when available.
            meta = manifest_files.get(filename) or {}
            expected_hash = meta.get('sha256')
            if expected_hash:
                actual_hash = _sha256_bytes(raw)
                if actual_hash != expected_hash:
                    results.append(
                        {
                            'key': ds.key,
                            'label': ds.label,
                            'status': 'error',
                            'message': (
                                f'Checksum mismatch for {filename} — ZIP may be '
                                'corrupt or altered. Re-export a clean backup.'
                            ),
                            'totals': {'error': 1},
                            'file': filename,
                        }
                    )
                    continue

            try:
                fmt, payload = _prepare_import_payload(filename, raw)
                dataset = fmt.create_dataset(payload)
                _drop_blank_dataset_rows(dataset)
                if not getattr(dataset, 'height', 0):
                    results.append(
                        {
                            'key': ds.key,
                            'label': ds.label,
                            'status': 'dry_run_ok' if dry_run else 'ok',
                            'message': 'Empty table (header only) — nothing to import.',
                            'totals': {
                                'new': 0,
                                'update': 0,
                                'skip': 0,
                                'error': 0,
                                'delete': 0,
                            },
                            'file': filename,
                        }
                    )
                    continue
            except Exception as exc:
                results.append(
                    {
                        'key': ds.key,
                        'label': ds.label,
                        'status': 'error',
                        'message': f'Could not read {filename}: {exc}',
                        'totals': {},
                    }
                )
                continue

            resource = ds.resource_factory()

            # Dry-run uses a light validator (seconds, not minutes).
            if dry_run:
                check = _validate_dataset_light(resource, dataset)
                results.append(
                    {
                        'key': ds.key,
                        'label': ds.label,
                        'status': 'dry_run_ok' if check['ok'] else 'error',
                        'message': check['message'],
                        'totals': check['totals'],
                        'file': filename,
                    }
                )
                continue

            try:
                # Do not wrap the whole table in one atomic(): a single bad row
                # on MySQL aborts the transaction and poisons every later row.
                result = _import_dataset_fast(resource, dataset, dry_run=False)
            except Exception as exc:
                results.append(
                    {
                        'key': ds.key,
                        'label': ds.label,
                        'status': 'error',
                        'message': str(exc),
                        'totals': {},
                    }
                )
                continue

            totals = {
                'new': result.totals.get(RowResult.IMPORT_TYPE_NEW, 0),
                'update': result.totals.get(RowResult.IMPORT_TYPE_UPDATE, 0),
                'skip': result.totals.get(RowResult.IMPORT_TYPE_SKIP, 0),
                'error': result.totals.get(RowResult.IMPORT_TYPE_ERROR, 0),
                'delete': result.totals.get(RowResult.IMPORT_TYPE_DELETE, 0),
            }
            error_msgs = _collect_import_errors(result)
            has_errors = (
                bool(result.has_errors())
                or totals['error'] > 0
                or bool(error_msgs)
            )

            if has_errors:
                message = (
                    '; '.join(error_msgs) if error_msgs else 'Import reported errors.'
                )
                status = 'error'
            else:
                message = 'Imported successfully.'
                status = 'ok'

            results.append(
                {
                    'key': ds.key,
                    'label': ds.label,
                    'status': status,
                    'message': message,
                    'totals': totals,
                    'file': filename,
                }
            )

        if restore_media:
            media_info = _restore_media_from_zip(zf, dry_run=dry_run)
            n_files = media_info.get('restored', 0)
            if dry_run:
                media_msg = 'Would restore {} file(s).'.format(n_files)
                media_status = 'dry_run_ok'
            else:
                media_msg = 'Restored {} file(s) into MEDIA_ROOT.'.format(n_files)
                media_status = 'ok'
            results.append(
                {
                    'key': '_media',
                    'label': 'Media files (logos & product images)',
                    'status': media_status,
                    'message': media_msg,
                    'totals': media_info,
                }
            )

    return results
