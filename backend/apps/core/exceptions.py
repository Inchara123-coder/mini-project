"""Custom DRF exception handler ensuring consistent JSON error envelopes."""
from rest_framework.views import exception_handler


def custom_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        return None

    detail = response.data
    if isinstance(detail, dict) and "success" in detail:
        return response

    message = "Request validation or authorization failed."
    if isinstance(detail, dict) and "detail" in detail:
        message = str(detail["detail"])
    elif isinstance(detail, list) and detail:
        message = str(detail[0])

    response.data = {
        "success": False,
        "message": message,
        "errors": detail,
    }
    return response
