const supportRequestForm = document.getElementById('supportRequestForm');

if (supportRequestForm) {
  const supportFormStatus = document.getElementById('supportFormStatus');
  const supportSubmitButton = supportRequestForm.querySelector('button[type="submit"]');
  const supportAttachmentInput = document.getElementById('supportAttachments');
  const supportEmailInput = document.getElementById('supportEmail');
  const supportPhoneInput = document.getElementById('supportPhone');
  const maxAttachmentCount = 5;
  const maxAttachmentBytes = 3 * 1024 * 1024;
  const maxAttachmentTotalBytes = 2.5 * 1024 * 1024;
  const acceptedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

  function setSupportStatus(message, isError = false) {
    supportFormStatus.textContent = message;
    supportFormStatus.classList.toggle('is-error', isError);
  }

  function readAttachment(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        const comma = dataUrl.indexOf(',');
        if (comma < 0) {
          reject(new Error('Nie udało się odczytać jednego ze zdjęć.'));
          return;
        }
        resolve({ name: file.name, contentType: file.type, data: dataUrl.slice(comma + 1) });
      }, { once: true });
      reader.addEventListener('error', () => reject(new Error('Nie udało się odczytać jednego ze zdjęć.')), { once: true });
      reader.readAsDataURL(file);
    });
  }

  function validateContact() {
    const hasEmail = Boolean(supportEmailInput.value.trim());
    const phone = supportPhoneInput.value.trim();
    const digits = phone.replace(/\D/g, '').length;
    const phoneIsValid = !phone || (/^[+0-9().\s-]+$/.test(phone) && digits >= 7 && digits <= 15);
    supportEmailInput.setCustomValidity(hasEmail || phone ? '' : 'Podaj adres e-mail lub numer telefonu.');
    supportPhoneInput.setCustomValidity(phoneIsValid ? '' : 'Podaj prawidłowy numer telefonu.');
    return phoneIsValid;
  }

  supportEmailInput.addEventListener('input', validateContact);
  supportPhoneInput.addEventListener('input', validateContact);

  supportRequestForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setSupportStatus('');
    validateContact();
    if (!supportRequestForm.reportValidity()) return;

    const files = Array.from(supportAttachmentInput.files || []);
    if (files.length > maxAttachmentCount) {
      setSupportStatus(`Możesz dołączyć maksymalnie ${maxAttachmentCount} zdjęć.`, true);
      return;
    }
    let totalBytes = 0;
    for (const file of files) {
      totalBytes += file.size;
      if (!acceptedImageTypes.has(file.type)) {
        setSupportStatus('Dodaj zdjęcia w formacie JPG, PNG albo WebP.', true);
        return;
      }
      if (file.size > maxAttachmentBytes) {
        setSupportStatus('Każde zdjęcie może mieć maksymalnie 3 MB.', true);
        return;
      }
    }
    if (totalBytes > maxAttachmentTotalBytes) {
      setSupportStatus('Łączny rozmiar zdjęć nie może przekraczać 2,5 MB.', true);
      return;
    }

    const formData = new FormData(supportRequestForm);
    const payload = {
      type: formData.get('type'),
      orderNumber: formData.get('orderNumber'),
      firstName: formData.get('firstName'),
      lastName: formData.get('lastName'),
      email: formData.get('email'),
      phone: formData.get('phone'),
      productDetails: formData.get('productDetails'),
      message: formData.get('message'),
      privacyAcknowledged: formData.get('privacyAcknowledged') === 'on',
      website: formData.get('website'),
      attachments: [],
    };

    supportSubmitButton.disabled = true;
    supportSubmitButton.setAttribute('aria-busy', 'true');
    setSupportStatus('Wysyłamy zgłoszenie…');
    try {
      payload.attachments = await Promise.all(files.map(readAttachment));
      const response = await fetch('/api/support-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'Nie udało się wysłać zgłoszenia. Spróbuj ponownie.');
      supportRequestForm.reset();
      validateContact();
      setSupportStatus('Zgłoszenie zostało zapisane w panelu administratora. Skontaktujemy się pod podanym adresem lub numerem telefonu.');
    } catch (error) {
      setSupportStatus(error.message || 'Nie udało się wysłać zgłoszenia. Spróbuj ponownie.', true);
    } finally {
      supportSubmitButton.disabled = false;
      supportSubmitButton.removeAttribute('aria-busy');
    }
  });
}
