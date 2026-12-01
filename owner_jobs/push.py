import json
import os

from pywebpush import webpush


def send_push(subscription, title, body, url=""):

    webpush(

        subscription_info=subscription,

        data=json.dumps({
            "title": title,
            "body": body,
            "url": url
        }),

        vapid_private_key=os.environ["VAPID_PRIVATE_KEY"],

        vapid_claims={
            "sub": "mailto:k.kouhei.16102@icloud.com"
        },
        timeout=10,
        ttl=3600,

    )


def send_push_to_user(user_doc, title, body, url=""):
    if os.getenv("OWNER_SUPPRESS_NOTIFICATIONS") == "1":
        return []
    """Send to every registered device, falling back to the old user field."""
    if str(user_doc.id) != "2510044":
        raise ValueError("Owner-only notification target")
    # Keep newly registered owner devices reachable after the isolated restore.
    owner_ref = user_doc.reference._client.document("legacyCareMate/2510044/users/2510044")
    refs = [user_doc.reference]
    if owner_ref.path != user_doc.reference.path:
        refs.append(owner_ref)
    device_docs = [row for ref in refs for row in ref.collection("pushSubscriptions").stream()]
    base = "https://doko2517027-bit.github.io/university-notifier-web/"
    if url.startswith(base) and not url.startswith(base + "owner2510044/"):
        url = base + "owner2510044/" + url[len(base):]
    targets = [
        (device.id, device.to_dict(), device.reference)
        for device in device_docs
        if (device.to_dict() or {}).get("endpoint")
    ]

    user = user_doc.to_dict() or {}
    seen_endpoints = {subscription["endpoint"] for _, subscription, _ in targets}
    for field in ("pushSubscription", "subscription"):
        legacy = user.get(field)
        endpoint = legacy.get("endpoint") if isinstance(legacy, dict) else None
        if endpoint and endpoint not in seen_endpoints:
            targets.append((field, legacy, None))
            seen_endpoints.add(endpoint)

    results = []
    delivered_endpoints = set()
    for device_id, subscription, reference in targets:
        if subscription["endpoint"] in delivered_endpoints:
            continue
        try:
            send_push(subscription, title, body, url)
            delivered_endpoints.add(subscription["endpoint"])
            results.append({"deviceId": device_id, "result": "sent"})
        except Exception as error:
            response = getattr(error, "response", None)
            status = getattr(response, "status_code", None)
            if status in (404, 410) and reference is not None:
                try:
                    reference.delete()
                except Exception:
                    pass
            results.append({
                "deviceId": device_id,
                "result": "failed",
                "statusCode": status,
            })

    return results
