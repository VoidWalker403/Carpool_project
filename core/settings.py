import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def env_list(name, default=""):
    return [
        item.strip() for item in os.getenv(name, default).split(",") if item.strip()
    ]


DEBUG = os.getenv("DJANGO_DEBUG", "0") == "1"
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "")
if DEBUG and not SECRET_KEY:
    SECRET_KEY = "development-only-not-for-production-" * 2
if not DEBUG and (len(SECRET_KEY) < 50 or SECRET_KEY.startswith("django-insecure-")):
    raise ImproperlyConfigured(
        "Set a new, random DJANGO_SECRET_KEY (at least 50 characters)."
    )
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1" if DEBUG else "")
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")
if not DEBUG and (not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS):
    raise ImproperlyConfigured("Set explicit DJANGO_ALLOWED_HOSTS for production.")

SECURE_SSL_REDIRECT = not DEBUG
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = os.getenv("HSTS_SUBDOMAINS") == "1"
SECURE_HSTS_PRELOAD = (
    SECURE_HSTS_INCLUDE_SUBDOMAINS and os.getenv("HSTS_PRELOAD") == "1"
)
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
# Only enable when a trusted ingress strips user-provided forwarding headers.
if os.getenv("DJANGO_TRUST_PROXY_HTTPS") == "1":
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

INSTALLED_APPS = [
    "core.operator.OperatorConfig",
    "django_otp",
    "django_otp.plugins.otp_totp",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.sites",
    "network",
    "trips",
    "accounts",
    "rest_framework",
    "core",
    "allauth",
    "allauth.account",
    "allauth.socialaccount",
    "allauth.socialaccount.providers.google",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "core.privacy.PrivatePages",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django_otp.middleware.OTPMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "allauth.account.middleware.AccountMiddleware",  # ✅ Added
]

ROOT_URLCONF = "core.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "accounts.identity.preferences",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "core.wsgi.application"

if os.getenv("POSTGRES_HOST"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.environ["POSTGRES_DB"],
            "USER": os.environ["POSTGRES_USER"],
            "PASSWORD": os.environ["POSTGRES_PASSWORD"],
            "HOST": os.environ["POSTGRES_HOST"],
            "PORT": os.getenv("POSTGRES_PORT", "5432"),
            "CONN_MAX_AGE": 60,
            "CONN_HEALTH_CHECKS": True,
            "OPTIONS": {"sslmode": os.getenv("POSTGRES_SSLMODE", "require")},
        }
    }
elif DEBUG:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }
else:
    raise ImproperlyConfigured(
        "Production requires PostgreSQL to serialize bookings safely."
    )

AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"
    },
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = os.getenv("DJANGO_TIME_ZONE", "Asia/Kolkata")
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [
    BASE_DIR / "static",
]

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.UserRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {"user": "120/min"},
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 30,
}

AUTHENTICATION_BACKENDS = [
    "accounts.backends.MemberBackend",
]

SITE_ID = 1

ACCOUNT_LOGIN_METHODS = {"username"}
ACCOUNT_SIGNUP_FIELDS = ["username*", "email*", "password1*", "password2*"]
ACCOUNT_EMAIL_VERIFICATION = "mandatory"

LOGIN_REDIRECT_URL = "/post-login/"
LOGOUT_REDIRECT_URL = "/login/"
SOCIALACCOUNT_LOGIN_ON_GET = False
SOCIALACCOUNT_AUTO_SIGNUP = False
LOGIN_URL = "/login/"

SOCIALACCOUNT_PROVIDERS = {
    "google": {
        "SCOPE": ["profile", "email"],
        "AUTH_PARAMS": {"access_type": "online"},
        "OAUTH_PKCE_ENABLED": True,
    }
}

# Same-origin web app. Run collectstatic before deployment.
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"
    },
}
if DEBUG:
    STORAGES["staticfiles"] = {
        "BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"
    }

# Optional shared Redis cache for throttles. In development, use the local cache.
if not DEBUG and not os.getenv("REDIS_URL"):
    raise ImproperlyConfigured("Set REDIS_URL for shared production rate limits.")
if os.getenv("REDIS_URL"):
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": os.environ["REDIS_URL"],
        }
    }

# Closed pilot defaults: operators provision accounts and verify drivers offline.
CARPOOL_OPEN_REGISTRATION = DEBUG
CARPOOL_REQUIRE_DRIVER_APPROVAL = not DEBUG
CARPOOL_REQUIRE_VERIFIED_MEMBER = not DEBUG
CARPOOL_START_PAUSED = not DEBUG

# Use an operator-supplied canonical origin for all links in email.
from urllib.parse import urlsplit

PUBLIC_ORIGIN = os.getenv(
    "CARPOOL_ORIGIN", "http://127.0.0.1:8000" if DEBUG else ""
).rstrip("/")
_origin = urlsplit(PUBLIC_ORIGIN)
if not DEBUG and (
    _origin.scheme != "https"
    or _origin.hostname not in ALLOWED_HOSTS
    or _origin.username
    or _origin.path
    or _origin.query
    or _origin.fragment
):
    raise ImproperlyConfigured(
        "Set CARPOOL_ORIGIN to the public HTTPS origin on an allowed host."
    )
OTP_TOTP_ISSUER = "Carpool"
PASSWORD_RESET_TIMEOUT = 1800
EMAIL_HOST = os.getenv("SMTP_HOST", "")
EMAIL_HOST_USER = os.getenv("SMTP_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("SMTP_PASSWORD", "")
DEFAULT_FROM_EMAIL = os.getenv("MAIL_FROM", "carpool@localhost")
SUPPORT_EMAIL = os.getenv("CARPOOL_SUPPORT_EMAIL", "").strip()
if SUPPORT_EMAIL:
    from django.core.validators import validate_email
    from django.core.exceptions import ValidationError

    try:
        validate_email(SUPPORT_EMAIL)
    except ValidationError as error:
        raise ImproperlyConfigured("Set a valid CARPOOL_SUPPORT_EMAIL.") from error
EMAIL_PORT = int(os.getenv("SMTP_PORT", "587"))
EMAIL_USE_TLS = True
EMAIL_TIMEOUT = 8
EMAIL_BACKEND = (
    "django.core.mail.backends.smtp.EmailBackend"
    if EMAIL_HOST
    else "django.core.mail.backends.locmem.EmailBackend"
)
if not DEBUG and (not EMAIL_HOST or not os.getenv("MAIL_FROM")):
    raise ImproperlyConfigured(
        "Configure SMTP_HOST and MAIL_FROM for invitations and account recovery."
    )
# Browsers need a same-origin Origin on form POST for Django CSRF checks.
SECURE_REFERRER_POLICY = "same-origin"
SESSION_COOKIE_AGE = 86400
DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024

from decimal import Decimal

CARPOOL_REVIEWED_ROADS = not DEBUG or os.getenv("CARPOOL_REVIEWED_ROADS") == "1"
CARPOOL_MAX_DETOUR_SECONDS = 1200
CARPOOL_INR_PER_KM = Decimal(os.getenv("CARPOOL_INR_PER_KM", "0" if not DEBUG else "3"))
if not CARPOOL_INR_PER_KM.is_finite() or not 0 <= CARPOOL_INR_PER_KM <= 100:
    raise ImproperlyConfigured("Configure CARPOOL_INR_PER_KM between 0 and 100.")

# No money moves without an explicitly configured provider. This release accepts only test keys.
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_TEST_KEY_ID", "")
RAZORPAY_SECRET = os.getenv("RAZORPAY_TEST_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_TEST_WEBHOOK_SECRET", "")
PAYMENT_TEST = bool(RAZORPAY_KEY_ID)
if PAYMENT_TEST and (
    not RAZORPAY_KEY_ID.startswith("rzp_test_")
    or not RAZORPAY_SECRET
    or not RAZORPAY_WEBHOOK_SECRET
):
    raise ImproperlyConfigured(
        "Set matching Razorpay test credentials and a webhook secret."
    )
