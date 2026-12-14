"""Standardized JSON response helpers matching frontend integration contract."""
from rest_framework import status
from rest_framework.response import Response


def success_response(message="Success", data=None, status_code=status.HTTP_200_OK):
    """Return consistent success envelope."""
    return Response(
        {
            "success": True,
            "message": message,
            "data": data if data is not None else {},
        },
        status=status_code,
    )


def error_response(message="Request failed", errors=None, status_code=status.HTTP_400_BAD_REQUEST):
    """Return consistent error envelope."""
    return Response(
        {
            "success": False,
            "message": message,
            "errors": errors if errors is not None else {},
        },
        status=status_code,
    )
