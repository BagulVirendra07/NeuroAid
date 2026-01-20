from flask import Blueprint, render_template, redirect, url_for, flash, request
from flask_login import login_user, logout_user, login_required, current_user
from neuroaid import db
from .models import User
from .forms import LoginForm, RegistrationForm
import logging

# Create a 'Blueprint' for auth routes.
# This helps organize our application into smaller, reusable parts.
bp = Blueprint('auth', __name__, url_prefix='/auth')

@bp.route('/login', methods=['GET', 'POST'])
def login():
    """Handles the login page for Guardians, Doctors, and Caregivers."""
    # If user is already logged in, send them to the main dashboard
    if current_user.is_authenticated:
        return redirect(url_for('routes.professional_dashboard'))
    
    form = LoginForm()
    if form.validate_on_submit():
        # Find the user by their email
        user = User.query.filter_by(email=form.email.data).first()
        
        # Check if user exists and password is correct
        if user is None or not user.check_password(form.password.data):
            flash('Invalid email or password', 'danger')
            return redirect(url_for('auth.login'))
        
        # Log the user in
        login_user(user)
        logging.info(f"User {user.email} logged in successfully.")
        
        # Redirect to the main dashboard after login
        return redirect(url_for('routes.professional_dashboard'))
        
    # If GET request or form validation failed, show the login page
    # We pass 'template_name_or_list' to render the patient portal
    return render_template('index.html', page_to_include='auth/login.html', form=form)

@bp.route('/logout')
@login_required
def logout():
    """Logs the current user out."""
    logging.info(f"User {current_user.email} logged out.")
    logout_user()
    return redirect(url_for('routes.index'))

@bp.route('/register', methods=['GET', 'POST'])
def register():
    """Handles the registration page for new users."""
    if current_user.is_authenticated:
        return redirect(url_for('routes.professional_dashboard'))
        
    form = RegistrationForm()
    if form.validate_on_submit():
        # Create a new User object
        user = User(
            email=form.email.data,
            role=form.role.data
        )
        user.set_password(form.password.data)
        
        # Add the new user to the database
        db.session.add(user)
        db.session.commit()
        
        logging.info(f"New user registered: {user.email} as {user.role}")
        flash('Congratulations, you are now a registered user!', 'success')
        
        # Redirect to the login page after successful registration
        return redirect(url_for('auth.login'))
        
    # If GET request or form failed, show the registration page
    return render_template('index.html', page_to_include='auth/register.html', form=form)