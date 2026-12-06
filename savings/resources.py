"""Import/export resources for savings service models."""

from django.contrib.auth import get_user_model
from import_export import fields, resources
from import_export.widgets import ForeignKeyWidget

from helper.import_export_widgets import LenientForeignKeyWidget
from members.models import Member

from .models import MemberSavingsAccount, SavingsProduct, SavingsTransaction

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


class SavingsProductResource(_BaseResource):
    class Meta(_BaseResource.Meta):
        model = SavingsProduct
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'description', 'name', 'code')


class MemberSavingsAccountResource(_BaseResource):
    member = fields.Field(
        column_name='member',
        attribute='member',
        widget=LenientForeignKeyWidget(Member, field='id'),
    )
    product = fields.Field(
        column_name='product',
        attribute='product',
        widget=LenientForeignKeyWidget(SavingsProduct, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = MemberSavingsAccount
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'notes', 'account_number', 'status')


class SavingsTransactionResource(_BaseResource):
    account = fields.Field(
        column_name='account',
        attribute='account',
        widget=LenientForeignKeyWidget(MemberSavingsAccount, field='id'),
    )
    performed_by = fields.Field(
        column_name='performed_by',
        attribute='performed_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = SavingsTransaction
        exclude = ('created_at', 'updated_at')
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'notes', 'reference', 'transaction_type')
