"""manabaのログイン認証状態を管理するコード。"""


def verified_status_fields(checked_at):
    return {
        "manabaVerified": True,
        "manabaVerifiedAt": checked_at,
        "manabaLastCheckedAt": checked_at,
        "manabaResetRequired": False,
        "manabaSetupSkipped": False,
        "manabaVerificationError": None,
    }


def rejected_status_fields(checked_at, reason="invalid_credentials"):
    return {
        "manabaVerified": False,
        "manabaVerifiedAt": None,
        "manabaLastCheckedAt": checked_at,
        "manabaResetRequired": True,
        "manabaVerificationError": reason,
    }