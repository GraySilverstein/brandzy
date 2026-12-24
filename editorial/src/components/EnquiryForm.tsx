import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { site } from '../content';
import { services } from '../content';
import { validateEnquiry } from '../../shared/lead-validation.mjs';
import { CONTACT } from '../../shared/contact-config.mjs';
import { getEmailDeliveryStatus, sendEnquiry, type EmailDeliveryStatus } from '../lib/contact';

interface EnquiryFormProps {
  initialService?: string;
  source?: string;
  formId?: string;
}

interface FormValues {
  name: string;
  email: string;
  company: string;
  websiteUrl: string;
  serviceSlug: string;
  message: string;
  consent: boolean;
}

type FormStatus = 'idle' | 'sending' | 'success' | 'duplicate' | 'error';

const copy = site.pages.contact.form;

const initialValues: FormValues = {
  name: '',
  email: '',
  company: '',
  websiteUrl: '',
  serviceSlug: '',
  message: '',
  consent: false,
};

export function EnquiryForm({ initialService = '', source = 'contact_page', formId = 'enquiry' }: EnquiryFormProps) {
  const validInitialService = useMemo(
    () => (services.some((service) => service.slug === initialService) ? initialService : ''),
    [initialService],
  );

  const [values, setValues] = useState<FormValues>({ ...initialValues, serviceSlug: validInitialService });
  const [hpField, setHpField] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<FormStatus>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [emailDelivery, setEmailDelivery] = useState<EmailDeliveryStatus>('checking');
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    setValues((current) => ({ ...current, serviceSlug: validInitialService }));
  }, [validInitialService]);

  useEffect(() => {
    let active = true;
    void getEmailDeliveryStatus().then((next) => {
      if (active) setEmailDelivery(next);
    });
    return () => {
      active = false;
    };
  }, []);

  const setField = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    if (errors[field]) {
      setErrors((current) => {
        const next = { ...current };
        delete next[field];
        return next;
      });
    }
  };

  const resetForm = () => {
    setValues({ ...initialValues, serviceSlug: validInitialService });
    setHpField('');
    setErrors({});
    setStatus('idle');
    setStatusMessage('');
    startedAtRef.current = Date.now();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'sending') return;

    const payload = {
      ...values,
      hpField,
      elapsedMs: Date.now() - startedAtRef.current,
      source,
      pageUrl: window.location.href,
    };

    const validation = validateEnquiry(payload);
    if (validation.bot) {
      // Honeypot or impossible timing: show no error detail and send nothing.
      setStatus('success');
      setStatusMessage('Thank you. Your enquiry has been received.');
      return;
    }
    if (!validation.ok) {
      setErrors(validation.errors);
      setStatus('error');
      setStatusMessage('Please check the highlighted fields and try again.');
      const firstKey = Object.keys(validation.errors)[0];
      if (firstKey) {
        window.requestAnimationFrame(() => {
          document.getElementById(`enquiry-${firstKey}`)?.focus();
        });
      }
      return;
    }

    setErrors({});
    setStatus('sending');
    setStatusMessage('Sending your enquiry…');
    const result = await sendEnquiry(payload);

    if (result.ok) {
      setStatus(result.duplicate ? 'duplicate' : 'success');
      setStatusMessage(result.message || 'Thank you. Your enquiry has been received.');
      setValues({ ...initialValues, serviceSlug: validInitialService });
      setHpField('');
      setErrors({});
      return;
    }

    setStatus('error');
    setErrors(result.errors || {});
    setStatusMessage(result.message || copy.errorBody);

    const firstKey = Object.keys(result.errors || {})[0];
    if (firstKey && firstKey !== 'form') {
      window.requestAnimationFrame(() => {
        document.getElementById(`enquiry-${firstKey}`)?.focus();
      });
    }
  };

  const delivery = copy.delivery;
  const resolvedDelivery: Exclude<EmailDeliveryStatus, 'checking'> =
    emailDelivery === 'checking' ? 'unknown' : emailDelivery;
  const deliveryCopy =
    resolvedDelivery === 'not_configured'
      ? { title: delivery.notConfiguredTitle, body: delivery.notConfiguredBody }
      : resolvedDelivery === 'configured'
        ? { title: delivery.configuredTitle, body: delivery.configuredBody }
        : { title: delivery.unknownTitle, body: delivery.unknownBody };
  const deliveryNotice = (
    <div className="enquiry-delivery" data-email-status={resolvedDelivery}>
      <p>
        <strong>{deliveryCopy.title}</strong> {deliveryCopy.body}{' '}
        <a href={CONTACT.email.href}>{CONTACT.email.label}</a> or{' '}
        <a href={CONTACT.whatsapp.href} target="_blank" rel="noopener noreferrer">
          WhatsApp
        </a>
        .
      </p>
    </div>
  );

  if (status === 'success' || status === 'duplicate') {
    return (
      <div className="enquiry-success" role="status">
        <p className="kicker">Enquiry received</p>
        <h3>{status === 'duplicate' ? 'We already have your enquiry.' : copy.successTitle}</h3>
        <p>{statusMessage || copy.successBody}</p>
        {deliveryNotice}
        <button type="button" className="btn btn--blue" onClick={resetForm}>
          Send another enquiry
        </button>
      </div>
    );
  }

  const isSending = status === 'sending';

  return (
    <form id={formId} className="enquiry-form" onSubmit={onSubmit} noValidate>
      <div className="enquiry-form__head">
        <div>
          <p className="kicker">Project desk</p>
          <h3>{copy.title}</h3>
        </div>
        <p className="enquiry-form__note">{copy.note}</p>
      </div>

      {deliveryNotice}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="enquiry-name">
            {copy.fields.name.label} <span className="field__required">*</span>
          </label>
          <input
            id="enquiry-name"
            name="name"
            type="text"
            autoComplete="name"
            placeholder={copy.fields.name.placeholder}
            value={values.name}
            onChange={(event) => setField('name', event.target.value)}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? 'enquiry-name-error' : undefined}
            required
          />
          {errors.name && (
            <p className="field__error" id="enquiry-name-error">
              {errors.name}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="enquiry-email">
            {copy.fields.email.label} <span className="field__required">*</span>
          </label>
          <input
            id="enquiry-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={copy.fields.email.placeholder}
            value={values.email}
            onChange={(event) => setField('email', event.target.value)}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? 'enquiry-email-error' : undefined}
            required
          />
          {errors.email && (
            <p className="field__error" id="enquiry-email-error">
              {errors.email}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="enquiry-company">
            {copy.fields.company.label} <span className="field__optional">optional</span>
          </label>
          <input
            id="enquiry-company"
            name="company"
            type="text"
            autoComplete="organization"
            placeholder={copy.fields.company.placeholder}
            value={values.company}
            onChange={(event) => setField('company', event.target.value)}
            aria-invalid={errors.company ? true : undefined}
            aria-describedby={errors.company ? 'enquiry-company-error' : undefined}
          />
          {errors.company && (
            <p className="field__error" id="enquiry-company-error">
              {errors.company}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="enquiry-websiteUrl">
            {copy.fields.websiteUrl.label} <span className="field__optional">optional</span>
          </label>
          <input
            id="enquiry-websiteUrl"
            name="websiteUrl"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder={copy.fields.websiteUrl.placeholder}
            value={values.websiteUrl}
            onChange={(event) => setField('websiteUrl', event.target.value)}
            aria-invalid={errors.websiteUrl ? true : undefined}
            aria-describedby={errors.websiteUrl ? 'enquiry-websiteUrl-error' : undefined}
          />
          {errors.websiteUrl && (
            <p className="field__error" id="enquiry-websiteUrl-error">
              {errors.websiteUrl}
            </p>
          )}
        </div>

        <div className="field field--full">
          <label htmlFor="enquiry-serviceSlug">
            {copy.fields.serviceSlug.label} <span className="field__optional">optional</span>
          </label>
          <select
            id="enquiry-serviceSlug"
            name="serviceSlug"
            value={values.serviceSlug}
            onChange={(event) => setField('serviceSlug', event.target.value)}
            aria-invalid={errors.serviceSlug ? true : undefined}
            aria-describedby={errors.serviceSlug ? 'enquiry-serviceSlug-error' : undefined}
          >
            <option value="">{copy.serviceNotSureLabel}</option>
            {services.map((service) => (
              <option key={service.id} value={service.slug}>
                {service.num} · {service.name} ({service.statusLabel})
              </option>
            ))}
          </select>
          {errors.serviceSlug && (
            <p className="field__error" id="enquiry-serviceSlug-error">
              {errors.serviceSlug}
            </p>
          )}
        </div>

        <div className="field field--full">
          <label htmlFor="enquiry-message">
            {copy.fields.message.label} <span className="field__required">*</span>
          </label>
          <textarea
            id="enquiry-message"
            name="message"
            rows={6}
            placeholder={copy.fields.message.placeholder}
            value={values.message}
            onChange={(event) => setField('message', event.target.value)}
            aria-invalid={errors.message ? true : undefined}
            aria-describedby={errors.message ? 'enquiry-message-error' : undefined}
            required
          />
          {errors.message && (
            <p className="field__error" id="enquiry-message-error">
              {errors.message}
            </p>
          )}
        </div>

        <div className="field field--full">
          <label className="checkbox" htmlFor="enquiry-consent">
            <input
              id="enquiry-consent"
              name="consent"
              type="checkbox"
              checked={values.consent}
              onChange={(event) => setField('consent', event.target.checked)}
              aria-invalid={errors.consent ? true : undefined}
              aria-describedby={errors.consent ? 'enquiry-consent-error' : undefined}
              required
            />
            <span>
              I agree that Brandzy may store and use these details to respond to my enquiry. See the{' '}
              <Link to="/privacy-policy" onClick={(event) => event.stopPropagation()}>
                Privacy Policy
              </Link>
              . <span className="field__required">*</span>
            </span>
          </label>
          {errors.consent && (
            <p className="field__error" id="enquiry-consent-error">
              {errors.consent}
            </p>
          )}
        </div>

        <div className="hp-field" aria-hidden="true">
          <label htmlFor="enquiry-hpField">Leave this field empty</label>
          <input
            id="enquiry-hpField"
            name="hpField"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={hpField}
            onChange={(event) => setHpField(event.target.value)}
          />
        </div>
      </div>

      <div
        className={`form-status${status === 'error' ? ' form-status--error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {status === 'error' && statusMessage ? (
          <p>{statusMessage}</p>
        ) : status === 'sending' ? (
          <p>{statusMessage}</p>
        ) : null}
        {errors.form && <p>{errors.form}</p>}
      </div>

      <div className="enquiry-form__submit">
        <button type="submit" className="btn btn--blue btn--large" disabled={isSending}>
          {isSending ? copy.submittingLabel : copy.submitLabel}
        </button>
        <p className="enquiry-form__privacy">
          Your details are used only to respond to this enquiry. Read the{' '}
          <Link to="/privacy-policy">Privacy Policy</Link>.
        </p>
      </div>
    </form>
  );
}
