// Функции для работы с аутентификацией и авторизацией

// Обновление профиля пользователя
async function handleProfileUpdate(e) {
    e.preventDefault();
    
    const email = document.getElementById('settings-email').value;
    const fullName = document.getElementById('settings-fullname').value;
    const pwInput = document.getElementById('settings-email-password');
    const emailChanging = email.trim().toLowerCase() !== String((appState.user && appState.user.email) || '').toLowerCase();
    if (emailChanging && pwInput && !pwInput.value) {
      showNotification(t('account.email.passwordError'), 'error');
      pwInput.focus();
      return;
    }
    
    try {
      const payload = { email: email.trim(), fullName };
      if (emailChanging && pwInput) {
        payload.currentPassword = window.FMVault
          ? (await window.FMVault.passwordFields(pwInput.value, null)).currentPassword
          : pwInput.value;
      }
      const response = await fetchWithAuth('/api/auth/me', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      
      if (!response.ok) {
        const data = await response.json();
        showNotification(data.message || t('auth.profile.updateError'), 'error');
        return;
      }
      
      const userData = await response.json();
      
      // Обновление данных пользователя в состоянии
      appState.user = {
        ...appState.user,
        email: userData.email,
        fullName: userData.fullName
      };
      if (pwInput) {
        pwInput.value = '';
        document.getElementById('settings-email-password-group').hidden = true;
      }
      
      showNotification(t('auth.profile.updated'), 'success');
    } catch (error) {
      console.error('Ошибка обновления профиля:', error);
      showNotification(t('auth.profile.updateFailed'), 'error');
    }
  }
  
  // Обновление пароля пользователя
  async function handlePasswordUpdate(e) {
    e.preventDefault();
    
    const currentPassword = document.getElementById('settings-current-password').value;
    const newPassword = document.getElementById('settings-new-password').value;
    const confirmPassword = document.getElementById('settings-confirm-password').value;
    
    if (newPassword !== confirmPassword) {
      showNotification(t('auth.password.mismatch'), 'error');
      return;
    }
    
    try {
      const fields = window.FMVault
        ? await window.FMVault.passwordFields(currentPassword, newPassword)
        : { currentPassword, password: newPassword };
      const response = await fetchWithAuth('/api/auth/me', {
        method: 'PUT',
        body: JSON.stringify(fields)
      });
      
      if (!response.ok) {
        const data = await response.json();
        showNotification(data.message || t('auth.password.updateError'), 'error');
        return;
      }
      
      // Сервер отзывает старые токены при смене пароля и отдаёт новый.
      const updated = await response.json().catch(() => ({}));
      if (updated && updated.token) localStorage.setItem('token', updated.token);
      if (window.FMVault && fields.wrapped_pw) window.FMVault.afterPasswordChange(fields.wrapped_pw);

      // Очистка полей формы
      document.getElementById('settings-current-password').value = '';
      document.getElementById('settings-new-password').value = '';
      document.getElementById('settings-confirm-password').value = '';
      
      showNotification(t('auth.password.updated'), 'success');
    } catch (error) {
      console.error('Ошибка обновления пароля:', error);
      showNotification(t('auth.password.updateFailed'), 'error');
    }
  }
  
  // Проверка токена
  async function validateToken() {
    const token = localStorage.getItem('token');
    
    if (!token) {
      return false;
    }
    
    try {
      const response = await fetch('/api/auth/validate', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      return response.ok;
    } catch (error) {
      console.error('Ошибка проверки токена:', error);
      return false;
    }
  }
  
  // Проверка прав доступа
  function hasPermission(permission) {
    // В будущем можно расширить для проверки прав доступа
    return appState.isAuthenticated;
  }