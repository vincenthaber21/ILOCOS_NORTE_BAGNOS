"""Import/export resources for palay trade service models."""

from django.contrib.auth import get_user_model
from import_export import fields, resources

from helper.import_export_widgets import LenientForeignKeyWidget
from members.models import Member

from .models import PalayCreditSettings, PalayTrade, PalayTradeProduct, PalayVariety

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


class PalayVarietyResource(_BaseResource):
    class Meta(_BaseResource.Meta):
        model = PalayVariety
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'description', 'name')


class PalayTradeProductResource(_BaseResource):
    variety = fields.Field(
        column_name='variety',
        attribute='variety',
        widget=LenientForeignKeyWidget(PalayVariety, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = PalayTradeProduct
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'description', 'name', 'code', 'grade', 'season')


class PalayCreditSettingsResource(_BaseResource):
    class Meta(_BaseResource.Meta):
        model = PalayCreditSettings
        exclude = ('updated_at',)
        import_id_fields = ('id',)


class PalayTradeResource(_BaseResource):
    product = fields.Field(
        column_name='product',
        attribute='product',
        widget=LenientForeignKeyWidget(PalayTradeProduct, field='id'),
    )
    member = fields.Field(
        column_name='member',
        attribute='member',
        widget=LenientForeignKeyWidget(Member, field='id'),
    )
    performed_by = fields.Field(
        column_name='performed_by',
        attribute='performed_by',
        widget=LenientForeignKeyWidget(User, field='id'),
    )

    class Meta(_BaseResource.Meta):
        model = PalayTrade
        import_id_fields = ('id',)

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'notes', 'party_name', 'reference', 'trade_type', 'status')
