from django import forms
from django.contrib.auth.forms import UserCreationForm
from django.contrib.auth.models import User
from django.utils import timezone
from network.models import Node
from trips.services import MAX_SEATS


ROLES = (("Passengers", "Find a ride"), ("Drivers", "Offer rides"))


class RoleForm(forms.Form):
    role = forms.ChoiceField(choices=ROLES, widget=forms.RadioSelect)


class SignUpForm(UserCreationForm):
    email = forms.EmailField(required=True)
    role = forms.ChoiceField(choices=ROLES, widget=forms.RadioSelect)

    class Meta:
        model = User
        fields = ("username", "email", "role", "password1", "password2")


class TripForm(forms.Form):
    start_node = forms.ModelChoiceField(queryset=Node.objects.all(), label="Starting stop")
    end_node = forms.ModelChoiceField(queryset=Node.objects.all(), label="Destination stop")
    departure_time = forms.DateTimeField(widget=forms.DateTimeInput(attrs={"type": "datetime-local"}, format="%Y-%m-%dT%H:%M"))
    max_passengers = forms.IntegerField(min_value=1, max_value=MAX_SEATS, initial=2, label="Passenger seats")


class RequestForm(forms.Form):
    pickup_node = forms.ModelChoiceField(queryset=Node.objects.all(), label="Pickup stop")
    destination_node = forms.ModelChoiceField(queryset=Node.objects.all(), label="Drop-off stop")
    requested_departure = forms.DateTimeField(widget=forms.DateTimeInput(attrs={"type": "datetime-local"}, format="%Y-%m-%dT%H:%M"))
