/**
 * Brandzy — Contact page code (Wix Velo).
 *
 * Required page elements (IDs):
 *   #enquiryForm (container, optional)   #nameInput       #emailInput
 *   #companyInput                         #websiteUrlInput #serviceSelect
 *   #messageInput                         #consentCheckbox #hpField (hidden, 0 height)
 *   #submitButton                         #formStatus (live region text)
 *   Optional field error texts: #nameError #emailError #websiteUrlError
 *                               #serviceError #messageError #consentError
 *
 * This page uses individual Velo input elements (not the Wix Forms app) so
 * that server-side validation, duplicate checks and status recording run in
 * backend/leads.web.js.
 */
import { submitEnquiry } from 'backend/leads.web.js';
import wixData from 'wix-data';
import wixLocation from 'wix-location';

const ERROR_IDS = {
  name: '#nameError',
  email: '#emailError',
  websiteUrl: '#websiteUrlError',
  serviceSlug: '#serviceError',
  message: '#messageError',
  consent: '#consentError',
};

let formStartedAt = Date.now();

function trySetText(selector, text) {
  try {
    $w(selector).text = text;
  } catch {
    // Optional element not present on the page.
  }
}

function clearErrors() {
  Object.keys(ERROR_IDS).forEach((field) => trySetText(ERROR_IDS[field], ''));
  $w('#formStatus').text = '';
}

function showErrors(errors) {
  Object.keys(errors || {}).forEach((field) => {
    const selector = ERROR_IDS[field];
    if (selector) {
      trySetText(selector, errors[field]);
    } else if (field === 'form') {
      trySetText('#formStatus', errors[field]);
    }
  });
}

async function populateServices() {
  try {
    const result = await wixData.query('Services').ascending('sortOrder').limit(50).find();
    const options = [{ label: 'Not sure yet', value: '' }];
    result.items.forEach((item) => {
      const suffix = item.status === 'available' ? '' : ` (${item.statusLabel})`;
      options.push({ label: `${item.title}${suffix}`, value: item.slug });
    });
    $w('#serviceSelect').options = options;

    const query = wixLocation.query || {};
    const requested = typeof query.service === 'string' ? query.service : '';
    if (requested && options.some((option) => option.value === requested)) {
      $w('#serviceSelect').value = requested;
    }
  } catch {
    $w('#serviceSelect').options = [{ label: 'Not sure yet', value: '' }];
  }
}

$w.onReady(function () {
  formStartedAt = Date.now();
  populateServices();

  $w('#submitButton').onClick(async () => {
    clearErrors();
    $w('#submitButton').disable();
    $w('#submitButton').label = 'Sending…';
    $w('#formStatus').text = 'Sending your enquiry…';

    try {
      const payload = {
        name: $w('#nameInput').value,
        email: $w('#emailInput').value,
        company: $w('#companyInput').value,
        websiteUrl: $w('#websiteUrlInput').value,
        serviceSlug: $w('#serviceSelect').value,
        message: $w('#messageInput').value,
        consent: $w('#consentCheckbox').checked,
        hpField: $w('#hpField').value,
        source: 'contact_page',
        pageUrl: typeof window !== 'undefined' && window.location ? window.location.href : '',
        elapsedMs: Date.now() - formStartedAt,
      };

      const result = await submitEnquiry(payload);

      if (result.ok) {
        $w('#formStatus').text = result.message || 'Thank you. Your enquiry has been received.';
        $w('#nameInput').value = '';
        $w('#emailInput').value = '';
        $w('#companyInput').value = '';
        $w('#websiteUrlInput').value = '';
        $w('#messageInput').value = '';
        $w('#consentCheckbox').checked = false;
        $w('#serviceSelect').value = '';
        formStartedAt = Date.now();
      } else {
        showErrors(result.errors);
        $w('#formStatus').text = result.message || 'Please check the highlighted fields and try again.';
        const firstField = Object.keys(result.errors || {})[0];
        const selectorMap = {
          name: '#nameInput',
          email: '#emailInput',
          websiteUrl: '#websiteUrlInput',
          serviceSlug: '#serviceSelect',
          message: '#messageInput',
          consent: '#consentCheckbox',
        };
        if (firstField && selectorMap[firstField]) {
          try {
            $w(selectorMap[firstField]).focus();
          } catch {
            // Focus is best effort.
          }
        }
      }
    } catch (error) {
      $w('#formStatus').text = 'We could not send your enquiry. Please try again in a moment.';
    } finally {
      $w('#submitButton').enable();
      $w('#submitButton').label = 'Send enquiry';
    }
  });
});
