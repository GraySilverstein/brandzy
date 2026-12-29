/**
 * Brandzy — Service detail dynamic page code (Wix Velo).
 *
 * Page: /services/{slug} bound to the Services CMS collection.
 * Required dataset: #servicesDataset
 * Required form elements: #nameInput #emailInput #companyInput #websiteUrlInput
 *   #messageInput #consentCheckbox #hpField #submitButton #formStatus
 * Optional error texts: #nameError #emailError #websiteUrlError
 *   #messageError #consentError
 *
 * The service interest is taken from the dynamic page item, so visitors do
 * not choose it again on the service page.
 */
import { submitEnquiry } from 'backend/leads.web.js';

let currentService = { slug: '', title: '' };
let formStartedAt = Date.now();

function trySetText(selector, text) {
  try {
    $w(selector).text = text;
  } catch {
    // Optional element not present.
  }
}

function clearErrors() {
  ['#nameError', '#emailError', '#websiteUrlError', '#messageError', '#consentError'].forEach((id) =>
    trySetText(id, '')
  );
  $w('#formStatus').text = '';
}

$w.onReady(function () {
  formStartedAt = Date.now();

  $w('#servicesDataset').onReady(() => {
    const item = $w('#servicesDataset').getCurrentItem();
    if (item && item.slug) {
      currentService = { slug: item.slug, title: item.title || '' };
    }
  });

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
        serviceSlug: currentService.slug,
        message: $w('#messageInput').value,
        consent: $w('#consentCheckbox').checked,
        hpField: $w('#hpField').value,
        source: 'service_page',
        pageUrl: typeof window !== 'undefined' && window.location ? window.location.href : '',
        elapsedMs: Date.now() - formStartedAt,
      };

      const result = await submitEnquiry(payload);

      if (result.ok) {
        $w('#formStatus').text = result.message || 'Thank you. Your enquiry has been received.';
        ['#nameInput', '#emailInput', '#companyInput', '#websiteUrlInput', '#messageInput'].forEach((id) => {
          $w(id).value = '';
        });
        $w('#consentCheckbox').checked = false;
        formStartedAt = Date.now();
      } else {
        const errorMap = {
          name: '#nameError',
          email: '#emailError',
          websiteUrl: '#websiteUrlError',
          message: '#messageError',
          consent: '#consentError',
        };
        Object.keys(result.errors || {}).forEach((field) => {
          if (errorMap[field]) trySetText(errorMap[field], result.errors[field]);
        });
        $w('#formStatus').text = result.message || 'Please check the highlighted fields and try again.';
      }
    } catch (error) {
      $w('#formStatus').text = 'We could not send your enquiry. Please try again in a moment.';
    } finally {
      $w('#submitButton').enable();
      $w('#submitButton').label = 'Send enquiry';
    }
  });
});
