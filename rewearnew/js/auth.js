// ============================================================
// auth.js — Complete Authentication System
// Used on: login.html, signup.html, forgot-password.html, reset-password.html
// Integrates with Supabase Auth and existing sessionStorage system
// ============================================================

// ---- AUTH MANAGER CLASS ----
class AuthManager {
  constructor() {
    this.currentUser = null;
    this.isInitialized = false;
    this.redirectAfterLogin = null;
    
    // Initialize auth state
    this.init();
  }

  async init() {
    // Prevent multiple initializations
    if (this.isInitialized) {
      console.log('[auth] Already initialized, skipping');
      return;
    }

    try {
      // Get current session from Supabase
      const { data: { session }, error } = await db.auth.getSession();
      
      if (error) {
        console.error('[auth] Session check failed:', error.message);
        this.clearAuthState();
        return;
      }

      if (session?.user) {
        this.currentUser = session.user;
        await this.syncUserSession(session.user);
      }

      // Listen for auth state changes (only once)
      db.auth.onAuthStateChange(async (event, session) => {
        console.log('[auth] State change:', event, session?.user?.email);
        
        // Ignore INITIAL_SESSION events to prevent duplicate processing
        if (event === 'INITIAL_SESSION') {
          console.log('[auth] Ignoring INITIAL_SESSION event');
          return;
        }
        
        if (event === 'SIGNED_IN' && session?.user) {
          this.currentUser = session.user;
          await this.syncUserSession(session.user);
          this.handleAuthRedirect();
        } else if (event === 'SIGNED_OUT') {
          this.currentUser = null;
          this.clearAuthState();
          this.redirectToLogin();
        }
      });

      this.isInitialized = true;
      console.log('[auth] Initialization complete');
    } catch (error) {
      console.error('[auth] Initialization failed:', error.message);
      this.isInitialized = true;
    }
  }

  // ---- AUTHENTICATION METHODS ----

  async signUp(email, password, userData = {}) {
    try {
      // Clean and validate email thoroughly
      const cleanEmail = String(email)
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '') // Remove any whitespace
        .replace(/\u200B/g, ''); // Remove zero-width spaces
      
      console.log('[auth] Attempting signup');
      console.log('[auth] Original email:', email);
      console.log('[auth] Cleaned email:', cleanEmail);
      console.log('[auth] Email length:', cleanEmail.length);
      console.log('[auth] Email type:', typeof cleanEmail);
      
      // Validate email format before sending
      if (!validators.email(cleanEmail)) {
        throw new Error('Invalid email format');
      }
      
      const { data, error } = await db.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            full_name: userData.name || '',
            account_type: userData.accountType || 'buyer'
          }
        }
      });

      if (error) {
        console.error('[auth] Sign up failed:', error.message);
        console.error('[auth] Error code:', error.code);
        console.error('[auth] Error status:', error.status);
        throw error;
      }

      console.log('[auth] Sign up successful, user:', data.user?.email);

      // Create user profile based on account type
      if (data.user && userData.accountType) {
        await this.createUserProfile(data.user, userData);
      }

      return { data, error: null };
    } catch (error) {
      console.error('[auth] Sign up exception:', error);
      return { data: null, error };
    }
  }

  async signIn(email, password, rememberMe = false) {
    try {
      const { data, error } = await db.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      // Set remember me preference
      if (rememberMe) {
        localStorage.setItem('rewear_remember_me', 'true');
      } else {
        localStorage.removeItem('rewear_remember_me');
      }

      return { data, error: null };
    } catch (error) {
      console.error('[auth] Sign in failed:', error.message);
      return { data: null, error };
    }
  }

  async signOut() {
    try {
      const { error } = await db.auth.signOut();
      if (error) throw error;
      
      this.clearAuthState();
      return { error: null };
    } catch (error) {
      console.error('[auth] Sign out failed:', error.message);
      return { error };
    }
  }

  async resetPassword(email) {
    try {
      const { data, error } = await db.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password.html`
      });

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      console.error('[auth] Password reset failed:', error.message);
      return { data: null, error };
    }
  }

  async updatePassword(newPassword) {
    try {
      const { data, error } = await db.auth.updateUser({
        password: newPassword
      });

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      console.error('[auth] Password update failed:', error.message);
      return { data: null, error };
    }
  }

  // ---- USER PROFILE MANAGEMENT ----

  async createUserProfile(user, userData) {
    try {
      if (userData.accountType === 'seller') {
        // Create seller profile
        const { error } = await db.from('sellers').insert({
          id: user.id,
          business_name: userData.name || '',
          email: user.email,
          phone: userData.phone || '',
          description: userData.description || '',
          verified: false,
          created_at: new Date().toISOString()
        });

        if (error && error.code !== '23505') { // Ignore duplicate key errors
          console.error('[auth] Seller profile creation failed:', error.message);
        }
      }

      // Create buyer profile (all users get a buyer profile)
      const { error: buyerError } = await db.from('buyers').insert({
        id: user.id,
        name: userData.name || '',
        email: user.email,
        phone: userData.phone || '',
        created_at: new Date().toISOString()
      });

      if (buyerError && buyerError.code !== '23505') {
        console.error('[auth] Buyer profile creation failed:', buyerError.message);
      }

    } catch (error) {
      console.error('[auth] Profile creation failed:', error.message);
    }
  }

  async getUserProfile() {
    if (!this.currentUser) return null;

    try {
      // Check if user is a seller
      const { data: sellerData } = await db
        .from('sellers')
        .select('*')
        .eq('id', this.currentUser.id)
        .single();

      // Get buyer profile
      const { data: buyerData } = await db
        .from('buyers')
        .select('*')
        .eq('id', this.currentUser.id)
        .single();

      return {
        user: this.currentUser,
        seller: sellerData,
        buyer: buyerData,
        accountType: sellerData ? 'seller' : 'buyer'
      };
    } catch (error) {
      console.error('[auth] Profile fetch failed:', error.message);
      return null;
    }
  }

  // ---- SESSION MANAGEMENT ----

  async syncUserSession(user) {
    try {
      // Get user profile to determine account type
      const profile = await this.getUserProfile();
      
      if (profile?.seller) {
        // Set seller session for backward compatibility
        sessionStorage.setItem('rewear_seller_id', user.id);
        sessionStorage.setItem('rewear_user_type', 'seller');
      } else {
        sessionStorage.setItem('rewear_user_type', 'buyer');
      }

      // Set common user session data
      sessionStorage.setItem('rewear_user_id', user.id);
      sessionStorage.setItem('rewear_user_email', user.email);
      
      // Store user metadata
      const userData = {
        id: user.id,
        email: user.email,
        name: user.user_metadata?.full_name || '',
        accountType: profile?.accountType || 'buyer',
        isVerified: profile?.seller?.verified || false
      };
      
      sessionStorage.setItem('rewear_user_data', JSON.stringify(userData));
      
    } catch (error) {
      console.error('[auth] Session sync failed:', error.message);
    }
  }

  clearAuthState() {
    // Clear all auth-related sessionStorage
    sessionStorage.removeItem('rewear_seller_id');
    sessionStorage.removeItem('rewear_user_id');
    sessionStorage.removeItem('rewear_user_email');
    sessionStorage.removeItem('rewear_user_type');
    sessionStorage.removeItem('rewear_user_data');
    sessionStorage.removeItem('rewear_admin');
  }

  // ---- NAVIGATION & REDIRECTS ----

  setRedirectAfterLogin(url) {
    this.redirectAfterLogin = url;
    sessionStorage.setItem('rewear_redirect_after_login', url);
  }

  handleAuthRedirect() {
    const redirect = this.redirectAfterLogin || sessionStorage.getItem('rewear_redirect_after_login');
    
    if (redirect) {
      sessionStorage.removeItem('rewear_redirect_after_login');
      this.redirectAfterLogin = null;
      window.location.href = redirect;
      return;
    }

    // Default redirects based on account type
    const userType = sessionStorage.getItem('rewear_user_type');
    if (userType === 'seller') {
      window.location.href = 'dashboard-seller.html';
    } else {
      window.location.href = 'index.html';
    }
  }

  redirectToLogin(message = null) {
    if (message) {
      sessionStorage.setItem('rewear_login_message', message);
    }
    
    // Save current page for redirect after login
    if (!window.location.pathname.includes('login.html') && 
        !window.location.pathname.includes('signup.html') &&
        !window.location.pathname.includes('forgot-password.html')) {
      this.setRedirectAfterLogin(window.location.href);
    }
    
    window.location.href = 'login.html';
  }

  // ---- AUTH GUARDS ----

  requireAuth(requiredType = null) {
    if (!this.currentUser) {
      this.redirectToLogin('Please log in to access this page.');
      return false;
    }

    if (requiredType) {
      const userType = sessionStorage.getItem('rewear_user_type');
      if (userType !== requiredType) {
        this.redirectToLogin(`This page requires a ${requiredType} account.`);
        return false;
      }
    }

    return true;
  }

  requireSeller() {
    return this.requireAuth('seller');
  }

  requireVerifiedSeller() {
    if (!this.requireSeller()) return false;

    const userData = JSON.parse(sessionStorage.getItem('rewear_user_data') || '{}');
    if (!userData.isVerified) {
      showError('Account Not Verified', 'Your seller account is pending admin approval.');
      return false;
    }

    return true;
  }

  // ---- PAGE INITIALIZERS ----

  initLoginPage() {
    // Show any pending messages
    const message = sessionStorage.getItem('rewear_login_message');
    if (message) {
      sessionStorage.removeItem('rewear_login_message');
      showError('Authentication Required', message);
    }

    // Redirect if already logged in
    if (this.currentUser) {
      this.handleAuthRedirect();
      return;
    }

    // Initialize form handlers
    this.setupLoginForm();
    this.setupPasswordToggle();
  }

  initSignupPage() {
    // Redirect if already logged in
    if (this.currentUser) {
      this.handleAuthRedirect();
      return;
    }

    // Initialize form handlers
    this.setupSignupForm();
    this.setupPasswordToggle();
  }

  initForgotPasswordPage() {
    // Initialize form handler
    this.setupForgotPasswordForm();
  }

  initResetPasswordPage() {
    // Initialize form handler
    this.setupResetPasswordForm();
  }

  // ---- FORM HANDLERS ----

  setupLoginForm() {
    const form = document.getElementById('loginForm');
    if (!form) return;

    // Prevent duplicate event listeners
    if (form.dataset.listenerAttached === 'true') {
      console.log('[auth] Login form listener already attached, skipping');
      return;
    }
    form.dataset.listenerAttached = 'true';

    let isSubmitting = false;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      // Prevent duplicate submissions
      if (isSubmitting) {
        console.log('[auth] Form already submitting, ignoring duplicate submission');
        return;
      }

      const email = document.getElementById('loginEmail').value.trim().toLowerCase();
      const password = document.getElementById('loginPassword').value;
      const rememberMe = document.getElementById('rememberMe').checked;

      // Clear previous errors
      this.clearFormErrors();

      // Validation
      if (!validators.email(email)) {
        this.showFieldError('emailError', validationMessages.email);
        return;
      }

      if (!password || password.length < 6) {
        this.showFieldError('passwordError', 'Password must be at least 6 characters');
        return;
      }

      // Set submitting flag and show loading state
      isSubmitting = true;
      this.setFormLoading(true);

      try {
        // Attempt sign in
        const { data, error } = await this.signIn(email, password, rememberMe);

        if (error) {
          let errorMessage = 'Login failed. Please try again.';
          
          if (error.message.includes('Invalid login credentials')) {
            errorMessage = 'Invalid email or password.';
          } else if (error.message.includes('Email not confirmed')) {
            errorMessage = 'Please check your email and click the confirmation link.';
          } else if (error.message.includes('Too many requests') || error.message.includes('rate limit')) {
            errorMessage = 'Too many login attempts. Please wait a moment and try again.';
          } else {
            errorMessage = `Login failed: ${error.message}`;
          }

          this.showFormError(errorMessage);
        }
        // Success is handled by onAuthStateChange
      } catch (err) {
        console.error('[auth] Unexpected error during login:', err);
        this.showFormError('An unexpected error occurred. Please try again.');
      } finally {
        // Reset submitting flag and loading state
        isSubmitting = false;
        this.setFormLoading(false);
      }
    });
  }

  setupSignupForm() {
    const form = document.getElementById('signupForm');
    if (!form) return;

    // Prevent duplicate event listeners
    if (form.dataset.listenerAttached === 'true') {
      console.log('[auth] Signup form listener already attached, skipping');
      return;
    }
    form.dataset.listenerAttached = 'true';

    let isSubmitting = false;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      // Prevent duplicate submissions
      if (isSubmitting) {
        console.log('[auth] Form already submitting, ignoring duplicate submission');
        return;
      }

      const name = document.getElementById('signupName').value.trim();
      const email = document.getElementById('signupEmail').value.trim().toLowerCase();
      const password = document.getElementById('signupPassword').value;
      const confirmPassword = document.getElementById('confirmPassword').value;
      const accountType = document.getElementById('accountType').value;
      const agreeTerms = document.getElementById('agreeTerms').checked;

      // Clear previous errors
      this.clearFormErrors();

      // Validation
      if (!name || name.length < 2) {
        this.showFieldError('nameError', 'Name must be at least 2 characters');
        return;
      }

      if (!validators.email(email)) {
        this.showFieldError('emailError', validationMessages.email);
        return;
      }

      if (!password || password.length < 8) {
        this.showFieldError('passwordError', 'Password must be at least 8 characters');
        return;
      }

      if (password !== confirmPassword) {
        this.showFieldError('confirmPasswordError', 'Passwords do not match');
        return;
      }

      if (!accountType) {
        this.showFieldError('accountTypeError', 'Please select an account type');
        return;
      }

      if (!agreeTerms) {
        this.showFormError('Please agree to the Terms of Service and Privacy Policy');
        return;
      }

      // Set submitting flag and show loading state
      isSubmitting = true;
      this.setFormLoading(true);

      try {
        // Attempt sign up
        const { data, error } = await this.signUp(email, password, {
          name,
          accountType
        });

        if (error) {
          let errorMessage = 'Sign up failed. Please try again.';
          
          console.error('[auth] Signup error details:', {
            message: error.message,
            code: error.code,
            status: error.status
          });
          
          if (error.message.includes('User already registered') || error.code === 'user_already_exists') {
            errorMessage = 'An account with this email already exists. Try logging in instead.';
          } else if (error.message.includes('Password should be at least') || error.message.includes('Password is too weak')) {
            errorMessage = 'Password is too weak. Please use a stronger password with at least 8 characters.';
          } else if (error.message.includes('Invalid email') || error.message.includes('invalid') || error.message.includes('Email address')) {
            errorMessage = 'The email address format is invalid. Please check and try again.';
          } else if (error.message.includes('rate limit') || error.message.includes('Too many') || error.status === 429) {
            errorMessage = 'Too many attempts. Please wait 5 minutes and try again.';
          } else if (error.message.includes('Email rate limit exceeded')) {
            errorMessage = 'Email rate limit exceeded. Please wait a few minutes before trying again.';
          } else if (error.code) {
            // Show error code for debugging
            errorMessage = `Sign up failed: ${error.message} (Code: ${error.code})`;
          } else {
            // Show the actual error message for debugging
            errorMessage = `Sign up failed: ${error.message}`;
          }

          this.showFormError(errorMessage);
        } else {
          // Show success message
          this.showFormSuccess('Account created! Please check your email to verify your account.');
        }
      } catch (err) {
        console.error('[auth] Unexpected error during signup:', err);
        this.showFormError('An unexpected error occurred. Please try again.');
      } finally {
        // Reset submitting flag and loading state
        isSubmitting = false;
        this.setFormLoading(false);
      }
    });
  }

  setupForgotPasswordForm() {
    const form = document.getElementById('forgotPasswordForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const email = document.getElementById('resetEmail').value.trim();

      // Clear previous errors
      this.clearFormErrors();

      // Validation
      if (!validators.email(email)) {
        this.showFieldError('emailError', validationMessages.email);
        return;
      }

      // Show loading state
      this.setFormLoading(true);

      // Send reset email
      const { data, error } = await this.resetPassword(email);

      this.setFormLoading(false);

      if (error) {
        this.showFormError('Failed to send reset email. Please try again.');
      } else {
        this.showFormSuccess('Reset link sent! Check your email for instructions.');
      }
    });
  }

  setupResetPasswordForm() {
    const form = document.getElementById('resetPasswordForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const password = document.getElementById('newPassword').value;
      const confirmPassword = document.getElementById('confirmNewPassword').value;

      // Clear previous errors
      this.clearFormErrors();

      // Validation
      if (!password || password.length < 8) {
        this.showFieldError('passwordError', 'Password must be at least 8 characters');
        return;
      }

      if (password !== confirmPassword) {
        this.showFieldError('confirmPasswordError', 'Passwords do not match');
        return;
      }

      // Show loading state
      this.setFormLoading(true);

      // Update password
      const { data, error } = await this.updatePassword(password);

      this.setFormLoading(false);

      if (error) {
        this.showFormError('Failed to update password. Please try again.');
      } else {
        this.showFormSuccess('Password updated successfully! Redirecting...');
        setTimeout(() => {
          window.location.href = 'dashboard-seller.html';
        }, 2000);
      }
    });
  }

  setupPasswordToggle() {
    // Handle password visibility toggles
    document.querySelectorAll('.password-toggle').forEach(toggle => {
      toggle.addEventListener('click', (e) => {
        e.preventDefault();
        const input = toggle.parentElement.querySelector('input[type="password"], input[type="text"]');
        const icon = toggle.querySelector('.password-toggle-icon');
        
        if (input.type === 'password') {
          input.type = 'text';
          icon.textContent = '🙈';
        } else {
          input.type = 'password';
          icon.textContent = '👁';
        }
      });
    });
  }

  // ---- UI HELPERS ----

  clearFormErrors() {
    document.querySelectorAll('.form-error').forEach(el => {
      el.textContent = '';
      el.classList.remove('visible');
    });
    document.querySelectorAll('.form-success').forEach(el => {
      el.classList.add('hidden');
    });
  }

  showFieldError(fieldId, message) {
    const errorEl = document.getElementById(fieldId);
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.classList.add('visible');
    }
  }

  showFormError(message) {
    const errorEl = document.getElementById('formError');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.classList.add('visible');
    }
  }

  showFormSuccess(message) {
    const successEl = document.getElementById('formSuccess');
    if (successEl) {
      const messageEl = successEl.querySelector('p');
      if (messageEl) messageEl.textContent = message;
      successEl.classList.remove('hidden');
    }
  }

  setFormLoading(loading) {
    const submitBtn = document.querySelector('.auth-submit');
    if (!submitBtn) return;

    const textEl = submitBtn.querySelector('.btn-text');
    const spinnerEl = submitBtn.querySelector('.btn-spinner');

    if (loading) {
      submitBtn.disabled = true;
      submitBtn.style.pointerEvents = 'none';
      submitBtn.style.opacity = '0.6';
      textEl?.classList.add('hidden');
      spinnerEl?.classList.remove('hidden');
    } else {
      submitBtn.disabled = false;
      submitBtn.style.pointerEvents = 'auto';
      submitBtn.style.opacity = '1';
      textEl?.classList.remove('hidden');
      spinnerEl?.classList.add('hidden');
    }
  }

  // ---- UTILITY METHODS ----

  getCurrentUser() {
    return this.currentUser;
  }

  isAuthenticated() {
    return !!this.currentUser;
  }

  getUserType() {
    return sessionStorage.getItem('rewear_user_type') || 'buyer';
  }

  isSeller() {
    return this.getUserType() === 'seller';
  }

  isVerifiedSeller() {
    const userData = JSON.parse(sessionStorage.getItem('rewear_user_data') || '{}');
    return this.isSeller() && userData.isVerified;
  }
}

// ---- GLOBAL INSTANCE ----
// Ensure only one instance exists
if (!window.authManager) {
  const authManager = new AuthManager();
  window.authManager = authManager;
  console.log('[auth] AuthManager instance created');
} else {
  console.log('[auth] Using existing AuthManager instance');
}

// ---- AUTH GUARDS FOR PROTECTED PAGES ----
function requireAuth(requiredType = null) {
  return window.authManager.requireAuth(requiredType);
}

function requireSeller() {
  return window.authManager.requireSeller();
}

function requireVerifiedSeller() {
  return window.authManager.requireVerifiedSeller();
}

// ---- LOGOUT FUNCTIONALITY ----
async function logout() {
  const { error } = await window.authManager.signOut();
  if (error) {
    showError('Logout Failed', error.message);
  }
}

// Add logout event listeners to any logout buttons
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-action="logout"]').forEach(btn => {
    btn.addEventListener('click', logout);
  });
});