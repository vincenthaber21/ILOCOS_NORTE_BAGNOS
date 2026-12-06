"""Django admin views for bulk data export / import."""

from __future__ import annotations

from django.contrib import admin, messages
from django.contrib.admin.views.decorators import staff_member_required
from django.http import HttpResponse, HttpResponseForbidden, JsonResponse
from django.shortcuts import render
from django.urls import path, reverse
from django.views.decorators.http import require_http_methods

from admin_panel.data_transfer import (
    build_export_zip,
    dataset_row_counts,
    get_datasets,
    import_from_zip,
)
from helper.login_helper import can_access_django_admin


def _deny_if_unauthorized(request):
    if not request.user.is_authenticated or not can_access_django_admin(request.user):
        return HttpResponseForbidden('You do not have permission to access this page.')
    return None


def _wants_json(request) -> bool:
    return (
        request.headers.get('X-Requested-With') == 'XMLHttpRequest'
        or 'application/json' in (request.headers.get('Accept') or '')
    )


def _summarize_import(import_results: list[dict], dry_run: bool) -> dict:
    ok = sum(1 for r in import_results if r['status'] in ('ok', 'dry_run_ok', 'cleared'))
    err = sum(1 for r in import_results if r['status'] == 'error')
    skipped = sum(
        1 for r in import_results if r['status'] in ('skipped', 'missing', 'warning')
    )
    totals = {'new': 0, 'update': 0, 'skip': 0, 'error': 0, 'delete': 0}
    for r in import_results:
        t = r.get('totals') or {}
        for key in totals:
            try:
                totals[key] += int(t.get(key) or 0)
            except (TypeError, ValueError):
                pass

    if err:
        failed = ', '.join(r['label'] for r in import_results if r['status'] == 'error')
        level = 'warning'
        message = (
            f'Import finished with {err} error(s). {ok} dataset(s) OK. '
            f'Failed: {failed}. See details in the results table.'
        )
    elif dry_run:
        level = 'info'
        message = (
            f'Dry-run complete — {ok} check(s) OK. Nothing was saved. '
            'Uncheck Dry-run only when you are ready for a real restore.'
        )
    else:
        level = 'success'
        cleared = sum(1 for r in import_results if r['status'] == 'cleared')
        extra = f' Cleared {cleared} table(s) first.' if cleared else ''
        message = (
            f'Import complete — {ok} dataset(s) imported successfully.{extra}'
        )

    return {
        'ok': ok,
        'error': err,
        'skipped': skipped,
        'totals': totals,
        'level': level,
        'message': message,
        'dry_run': dry_run,
    }


@staff_member_required
@require_http_methods(['GET', 'POST'])
def data_transfer_view(request):
    denied = _deny_if_unauthorized(request)
    if denied:
        return denied

    datasets = dataset_row_counts()
    groups: dict[str, list] = {}
    for row in datasets:
        groups.setdefault(row['group'], []).append(row)

    import_results = None
    import_summary = None

    if request.method == 'POST':
        # Prefer dt_action — buttons named "action" shadow HTMLFormElement.action in JS.
        action = request.POST.get('dt_action') or request.POST.get('action')
        selected = request.POST.getlist('datasets')
        if not selected:
            selected = [d.key for d in get_datasets()]
        wants_json = _wants_json(request)

        if action == 'export':
            file_format = request.POST.get('file_format', 'csv')
            include_media = request.POST.get('include_media') == '1'
            try:
                zip_bytes, filename = build_export_zip(
                    selected,
                    file_format=file_format,
                    include_media=include_media,
                )
            except Exception as exc:
                msg = f'Export failed: {exc}'
                if wants_json:
                    return JsonResponse({'ok': False, 'message': msg}, status=500)
                messages.error(request, msg)
            else:
                response = HttpResponse(zip_bytes, content_type='application/zip')
                response['Content-Disposition'] = f'attachment; filename="{filename}"'
                response['X-Export-Filename'] = filename
                return response

        if action == 'import':
            upload = request.FILES.get('import_file')
            dry_run = request.POST.get('dry_run') == '1'
            restore_media = request.POST.get('restore_media') == '1'
            clear_before_import = request.POST.get('clear_before_import') == '1'
            confirm_write = request.POST.get('confirm_write') == '1'

            if not upload:
                msg = 'Please choose a ZIP file to import.'
                if wants_json:
                    return JsonResponse({'ok': False, 'message': msg}, status=400)
                messages.error(request, msg)
            elif not upload.name.lower().endswith('.zip'):
                msg = 'Import file must be a .zip export from this page.'
                if wants_json:
                    return JsonResponse({'ok': False, 'message': msg}, status=400)
                messages.error(request, msg)
            elif not dry_run and not confirm_write:
                msg = (
                    'For safety, confirm database writes before a real import '
                    '(or keep Dry-run checked).'
                )
                if wants_json:
                    return JsonResponse({'ok': False, 'message': msg}, status=400)
                messages.error(request, msg)
            else:
                try:
                    import_results = import_from_zip(
                        upload.read(),
                        keys=selected,
                        dry_run=dry_run,
                        restore_media=restore_media,
                        clear_before_import=clear_before_import and not dry_run,
                    )
                    import_summary = _summarize_import(import_results, dry_run)
                    if wants_json:
                        # Refresh counts after a real import so the UI can update.
                        refreshed = dataset_row_counts() if not dry_run else datasets
                        return JsonResponse(
                            {
                                'ok': import_summary['error'] == 0,
                                'message': import_summary['message'],
                                'level': import_summary['level'],
                                'summary': import_summary,
                                'results': import_results,
                                'total_rows': sum(r['count'] for r in refreshed),
                                'datasets': refreshed,
                            }
                        )
                    if import_summary['level'] == 'warning':
                        messages.warning(request, import_summary['message'])
                    elif import_summary['level'] == 'info':
                        messages.info(request, import_summary['message'])
                    else:
                        messages.success(request, import_summary['message'])
                    # Refresh table row counts after a real import.
                    if not dry_run:
                        datasets = dataset_row_counts()
                        groups = {}
                        for row in datasets:
                            groups.setdefault(row['group'], []).append(row)
                except Exception as exc:
                    msg = f'Import failed: {exc}'
                    if wants_json:
                        return JsonResponse({'ok': False, 'message': msg}, status=500)
                    messages.error(request, msg)

    context = {
        **admin.site.each_context(request),
        'title': 'Export / Import all database data',
        'groups': groups,
        'total_rows': sum(r['count'] for r in datasets),
        'import_results': import_results,
        'import_summary': import_summary,
        'data_transfer_url': reverse('admin_data_transfer'),
    }
    return render(request, 'admin/data_transfer.html', context)


def get_data_transfer_urls():
    """URL patterns to mount before admin.site.urls."""
    return [
        path(
            'admin/data-transfer/',
            admin.site.admin_view(data_transfer_view),
            name='admin_data_transfer',
        ),
    ]
