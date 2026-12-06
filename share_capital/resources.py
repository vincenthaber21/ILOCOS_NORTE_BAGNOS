"""Import/export resources for share capital product templates."""

from import_export import resources

from .models import ShareCapitalProduct


def _blank_to_empty(row, *keys):
    for key in keys:
        if key in row and (row[key] is None or str(row[key]).strip() == ''):
            row[key] = ''


class ShareCapitalProductResource(resources.ModelResource):
    class Meta:
        model = ShareCapitalProduct
        # Preserve UUID primary keys so restores stay FK-safe.
        import_id_fields = ('id',)
        skip_unchanged = True
        report_skipped = True

    def before_import_row(self, row, **kwargs):
        _blank_to_empty(row, 'description', 'name', 'code')
