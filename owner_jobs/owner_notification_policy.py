"""Separate a known external human-verification block from failed core jobs."""
def notification_warnings(results):
    if not results:
        raise RuntimeError('No notification task results')
    warnings=[]
    for row in results:
        if row.get('success'):
            continue
        if row.get('name') == 'checkOwnerActiveMail' and row.get('code') == 'mail-manual-verification-required':
            warnings.append('activeMail_manual_verification_required')
        else:
            raise RuntimeError('A notification task failed')
    return warnings
