from django.utils.cache import add_never_cache_headers


class PrivatePages:
    """Keep authenticated pages and bearer links out of browser and proxy caches."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if not request.path.startswith("/static/"):
            add_never_cache_headers(response)
        response["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(self)"
        if not request.path.startswith("/admin/"):
            response["Content-Security-Policy"] = (
                "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; "
                "style-src 'self' 'unsafe-inline'; form-action 'self' https://rzp.io https://rzp.io.in https://razorpay.com"
            )
        return response
