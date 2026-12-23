from django.contrib.admin.apps import AdminConfig


class OperatorConfig(AdminConfig):
    default_site = "core.operator_site.OperatorSite"
