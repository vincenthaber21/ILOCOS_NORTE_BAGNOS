"""Import/export resources for loan service models."""

from django.contrib.auth import get_user_model
from import_export import fields, resources

from helper.import_export_widgets import LenientForeignKeyWidget

from .models import (
    AmortizationSchedule,
    Collateral,
    CommitteeReview,
    CreditInvestigation,
    DelinquencyRecord,
    Disbursement,
    EligibilityVerification,
    InsuranceEnrollment,
    LoanApplication,
    LoanApplicationAuditLog,
    LoanCommitteeVote,
    LoanDocumentation,
    LoanInquiry,
    LoanProduct,
    LoanSettlement,
    LoanSettings,
    LumpSumPayoff,
    NotificationLog,
    Payment,
    PaymentOption,
    RequiredDocument,
    SubmittedDocument,
)

User = get_user_model()


def _blank_to_empty(row, *keys):
    for key in keys:
        if key in row and (row[key] is None or str(row[key]).strip() == ''):
            row[key] = ''


class _BaseResource(resources.ModelResource):
    class Meta:
        abstract = True
        skip_unchanged = True
        report_skipped = True

    def before_import_row(self, row, **kwargs):
        # Common text columns that MySQL stores as NOT NULL.
        _blank_to_empty(
            row,
            'description',
            'notes',
            'remarks',
            'purpose',
            'message',
            'document_type',
            'release_notes',
            'follow_up_notes',
            'loan_purpose_assessment',
            'other_deduction_label',
            'reference_number',
            'or_number',
            'channel',
            'actor_label',
            'action',
            'vote',
            'decision',
            'recommendation',
            'option',
            'disbursement_method',
            'payment_method',
            'payment_mode',
            'insurance_type',
            'signing_method',
            'collateral_release_notes',
        )


class LoanSettingsResource(_BaseResource):
    class Meta(_BaseResource.Meta):
        model = LoanSettings
        exclude = ('updated_at',)
        import_id_fields = ('id',)


class LoanProductResource(_BaseResource):
    class Meta(_BaseResource.Meta):
        model = LoanProduct
        import_id_fields = ('id',)


class LoanInquiryResource(_BaseResource):
    member = fields.Field(
        column_name='member',
        attribute='member',
        widget=LenientForeignKeyWidget(User, field='id'),
    )
    loan_product = fields.Field(
        column_name='loan_product',
        attribute='loan_product',
        widget=LenientForeignKeyWidget(LoanProduct, field='id'),
    )
    staff_handled_by = fields.Field(
        column_name='staff_handled_by',
        attribute='staff_handled_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanInquiry
        import_id_fields = ('id',)


class LoanApplicationResource(_BaseResource):
    """Restores FSM status by writing through __dict__ (bypasses protected field)."""

    member = fields.Field(
        column_name='member',
        attribute='member',
        widget=LenientForeignKeyWidget(User, field='id'),
    )
    loan_product = fields.Field(
        column_name='loan_product',
        attribute='loan_product',
        widget=LenientForeignKeyWidget(LoanProduct, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanApplication
        import_id_fields = ('id',)

    def import_field(self, field, obj, data, is_m2m=False, **kwargs):
        if getattr(field, 'attribute', None) == 'status':
            value = field.clean(data, obj)
            if value is not None and str(value).strip() != '':
                obj.__dict__['status'] = value
            return
        super().import_field(field, obj, data, is_m2m=is_m2m, **kwargs)


class RequiredDocumentResource(_BaseResource):
    loan_product = fields.Field(
        column_name='loan_product',
        attribute='loan_product',
        widget=LenientForeignKeyWidget(LoanProduct, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = RequiredDocument
        import_id_fields = ('id',)


class SubmittedDocumentResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = SubmittedDocument
        exclude = ('uploaded_at',)
        import_id_fields = ('id',)


class EligibilityVerificationResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    verified_by = fields.Field(
        column_name='verified_by',
        attribute='verified_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = EligibilityVerification
        import_id_fields = ('id',)


class CreditInvestigationResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    evaluated_by = fields.Field(
        column_name='evaluated_by',
        attribute='evaluated_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = CreditInvestigation
        import_id_fields = ('id',)


class CommitteeReviewResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = CommitteeReview
        exclude = ('reviewed_by',)
        import_id_fields = ('id',)


class LoanCommitteeVoteResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    user = fields.Field(
        column_name='user',
        attribute='user',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanCommitteeVote
        import_id_fields = ('id',)


class InsuranceEnrollmentResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = InsuranceEnrollment
        import_id_fields = ('id',)


class LoanDocumentationResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    signed_hard_copy_uploaded_by = fields.Field(
        column_name='signed_hard_copy_uploaded_by',
        attribute='signed_hard_copy_uploaded_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )
    witnessed_by = fields.Field(
        column_name='witnessed_by',
        attribute='witnessed_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanDocumentation
        import_id_fields = ('id',)


class DisbursementResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    disbursed_by = fields.Field(
        column_name='disbursed_by',
        attribute='disbursed_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = Disbursement
        import_id_fields = ('id',)


class CollateralResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = Collateral
        import_id_fields = ('id',)


class PaymentOptionResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = PaymentOption
        import_id_fields = ('id',)


class AmortizationScheduleResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = AmortizationSchedule
        import_id_fields = ('id',)


class LumpSumPayoffResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LumpSumPayoff
        import_id_fields = ('id',)


class PaymentResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    collected_by = fields.Field(
        column_name='collected_by',
        attribute='collected_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )
    applied_to_installment = fields.Field(
        column_name='applied_to_installment',
        attribute='applied_to_installment',
        widget=LenientForeignKeyWidget(AmortizationSchedule, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = Payment
        import_id_fields = ('id',)


class DelinquencyRecordResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = DelinquencyRecord
        import_id_fields = ('id',)


class LoanSettlementResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    closed_by = fields.Field(
        column_name='closed_by',
        attribute='closed_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanSettlement
        import_id_fields = ('id',)


class NotificationLogResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = NotificationLog
        import_id_fields = ('id',)


class LoanApplicationAuditLogResource(_BaseResource):
    application = fields.Field(
        column_name='application',
        attribute='application',
        widget=LenientForeignKeyWidget(LoanApplication, field='id'),
    )
    actor = fields.Field(
        column_name='actor',
        attribute='actor',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = LoanApplicationAuditLog
        import_id_fields = ('id',)
