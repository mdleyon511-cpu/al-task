"use client";

import Image from "next/image";
import { useActionState, useState, type ReactNode } from "react";
import { adminAction } from "@/lib/admin/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import type { WebsiteSettings } from "@/lib/settings/website";
import { cardCls, FieldError, fieldErrors, inputCls, Message, SubmitButton } from "./ui";

const TIME_ZONES = [
  "UTC", "Asia/Dhaka", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Dubai",
  "Asia/Singapore", "Asia/Tokyo", "Europe/London", "Europe/Berlin",
  "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney",
] as const;

function SectionHeading({ number, title, note }: { number: string; title: string; note: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-xs font-bold text-indigo-700">{number}</span>
      <div>
        <h2 className="text-base font-semibold text-slate-950">{title}</h2>
        <p className="mt-0.5 text-xs leading-5 text-slate-600">{note}</p>
      </div>
    </div>
  );
}

function Field({ name, label, error, children }: { name: string; label: string; error?: string; children: ReactNode }) {
  const id = `website-${name}`;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-xs font-medium text-slate-700">{label}</label>
      {children}
      <FieldError id={`${id}-error`} text={error} />
    </div>
  );
}

export function WebsiteSettingsPanel({
  initialSettings,
  canManage,
  loadError,
}: {
  initialSettings: WebsiteSettings;
  canManage: boolean;
  loadError: boolean;
}) {
  const [state, run] = useActionState<ActionState<unknown>, FormData>(adminAction, IDLE);
  const errors = fieldErrors(state);
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(initialSettings.maintenance.enabled);
  const [announcementEnabled, setAnnouncementEnabled] = useState(initialSettings.announcement.enabled);

  if (!canManage) {
    return (
      <div className="mt-6 space-y-4">
        <div className={cardCls}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-950">Current website configuration</h2>
              <p className="mt-1 text-sm text-slate-600">Read-only access. A user with settings.manage permission is required to make changes.</p>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">View only</span>
          </div>
          {loadError ? <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Settings could not be loaded. The values below are safe defaults, not confirmed live values.</p> : null}
          <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div><dt className="text-xs text-slate-500">Platform name</dt><dd className="mt-1 font-medium text-slate-900">{initialSettings.platformName}</dd></div>
            <div><dt className="text-xs text-slate-500">Logo reference</dt><dd className="mt-1 break-all text-sm text-slate-800">{initialSettings.logoReference}</dd></div>
            <div><dt className="text-xs text-slate-500">Support email</dt><dd className="mt-1 break-all text-sm text-slate-800">{initialSettings.support.email || "Not configured"}</dd></div>
            <div><dt className="text-xs text-slate-500">Support website</dt><dd className="mt-1 break-all text-sm text-slate-800">{initialSettings.support.website || "Not configured"}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Support note</dt><dd className="mt-1 text-sm leading-5 text-slate-800">{initialSettings.support.message || "Not configured"}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Website description</dt><dd className="mt-1 text-sm leading-5 text-slate-800">{initialSettings.website.description}</dd></div>
            <div><dt className="text-xs text-slate-500">Default language</dt><dd className="mt-1 font-medium text-slate-900">{initialSettings.website.defaultLanguage === "bn" ? "বাংলা" : "English"}</dd></div>
            <div><dt className="text-xs text-slate-500">Default time zone</dt><dd className="mt-1 font-medium text-slate-900">{initialSettings.website.timeZone}</dd></div>
            <div><dt className="text-xs text-slate-500">Maintenance</dt><dd className="mt-1 font-medium text-slate-900">{initialSettings.maintenance.enabled ? "Enabled" : "Disabled"}</dd></div>
            {initialSettings.maintenance.enabled ? <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Maintenance message</dt><dd className="mt-1 text-sm text-slate-800">{initialSettings.maintenance.message}</dd></div> : null}
            <div><dt className="text-xs text-slate-500">Public announcement</dt><dd className="mt-1 font-medium text-slate-900">{initialSettings.announcement.enabled ? "Visible" : "Off"}</dd></div>
            {initialSettings.announcement.enabled ? (
              <div className="sm:col-span-2 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
                <dt className="text-xs font-medium text-indigo-800">{initialSettings.announcement.title}</dt>
                <dd className="mt-1 text-sm leading-5 text-slate-800">{initialSettings.announcement.message}</dd>
                {initialSettings.announcement.linkLabel && initialSettings.announcement.linkUrl ? <dd className="mt-2 text-xs font-medium text-indigo-700">{initialSettings.announcement.linkLabel}: {initialSettings.announcement.linkUrl}</dd> : null}
              </div>
            ) : null}
          </dl>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-5">
      <div className="settings-motion-in rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-white to-indigo-50/70 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-700">Platform configuration</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">Your website, in one place</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">Update public identity, support details and visitor notices. Changes are saved together and recorded in the admin activity log.</p>
          </div>
          <div className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">Admin controls</div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3"><p className="text-[11px] text-slate-500">Platform</p><p className="mt-1 truncate text-sm font-semibold text-slate-900">{initialSettings.platformName}</p></div>
          <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3"><p className="text-[11px] text-slate-500">Language</p><p className="mt-1 text-sm font-semibold text-slate-900">{initialSettings.website.defaultLanguage === "bn" ? "বাংলা" : "English"}</p></div>
          <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3"><p className="text-[11px] text-slate-500">Maintenance</p><p className="mt-1 text-sm font-semibold text-slate-900">{maintenanceEnabled ? "On" : "Off"}</p></div>
          <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3"><p className="text-[11px] text-slate-500">Public notice</p><p className="mt-1 text-sm font-semibold text-slate-900">{announcementEnabled ? "On" : "Off"}</p></div>
        </div>
      </div>

      {loadError ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Current settings could not be loaded. Editing has been disabled to avoid overwriting values with defaults.</p> : null}
      <form action={run} className="space-y-5" aria-label="Website settings form">
        <input type="hidden" name="actionId" value="website-configuration-save" />
        <fieldset disabled={loadError} className="space-y-5 disabled:opacity-60">
          <div className={cardCls}>
            <SectionHeading number="01" title="Platform identity" note="The public name and logo reference used by the AL Task site." />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="platform_name" label="Platform name" error={errors.platform_name}>
                <input id="website-platform_name" name="platform_name" required minLength={2} maxLength={80} defaultValue={initialSettings.platformName} aria-invalid={!!errors.platform_name} aria-describedby={errors.platform_name ? "website-platform_name-error" : undefined} className={inputCls} />
              </Field>
              <Field name="logo_reference" label="Logo reference" error={errors.logo_reference}>
                <input id="website-logo_reference" name="logo_reference" maxLength={500} defaultValue={initialSettings.logoReference} placeholder="/logos/al-task-logo.png or https://…" aria-invalid={!!errors.logo_reference} aria-describedby={errors.logo_reference ? "website-logo_reference-error" : undefined} className={inputCls} />
              </Field>
            </div>
            <p className="mt-3 text-xs text-slate-500">Use a local file path or an HTTPS image URL. Only the reference is stored; the logo file itself is not uploaded here.</p>
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white">
                <Image src={initialSettings.logoReference} alt="" width={48} height={48} unoptimized className="h-full w-full object-contain" />
              </div>
              <div className="min-w-0"><p className="text-xs font-medium text-slate-700">Current logo reference</p><p className="mt-0.5 truncate text-xs text-slate-500">{initialSettings.logoReference}</p></div>
            </div>
          </div>

          <div className={cardCls}>
            <SectionHeading number="02" title="Support information" note="Contact details shown in the public site footer." />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="support_email" label="Support email" error={errors.support_email}>
                <input id="website-support_email" name="support_email" type="email" maxLength={254} defaultValue={initialSettings.support.email} placeholder="support@example.com" aria-invalid={!!errors.support_email} aria-describedby={errors.support_email ? "website-support_email-error" : undefined} className={inputCls} />
              </Field>
              <Field name="support_website" label="Support website or help page" error={errors.support_website}>
                <input id="website-support_website" name="support_website" maxLength={500} defaultValue={initialSettings.support.website} placeholder="/account/help or https://…" aria-invalid={!!errors.support_website} aria-describedby={errors.support_website ? "website-support_website-error" : undefined} className={inputCls} />
              </Field>
            </div>
            <div className="mt-4">
              <Field name="support_message" label="Support note" error={errors.support_message}>
                <textarea id="website-support_message" name="support_message" rows={2} maxLength={180} defaultValue={initialSettings.support.message} aria-invalid={!!errors.support_message} aria-describedby={errors.support_message ? "website-support_message-error" : undefined} className={inputCls} />
              </Field>
            </div>
          </div>

          <div className={cardCls}>
            <SectionHeading number="03" title="Website configuration" note="Public metadata and defaults. A user's own saved language preference still takes priority." />
            <Field name="site_description" label="Website description" error={errors.site_description}>
              <textarea id="website-site_description" name="site_description" rows={3} required minLength={20} maxLength={240} defaultValue={initialSettings.website.description} aria-invalid={!!errors.site_description} aria-describedby={errors.site_description ? "website-site_description-error" : undefined} className={inputCls} />
            </Field>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field name="default_language" label="Default language" error={errors.default_language}>
                <select id="website-default_language" name="default_language" defaultValue={initialSettings.website.defaultLanguage} aria-invalid={!!errors.default_language} aria-describedby={errors.default_language ? "website-default_language-error" : undefined} className={inputCls}>
                  <option value="en">English</option><option value="bn">বাংলা</option>
                </select>
              </Field>
              <Field name="time_zone" label="Default time zone" error={errors.time_zone}>
                <select id="website-time_zone" name="time_zone" defaultValue={TIME_ZONES.includes(initialSettings.website.timeZone as typeof TIME_ZONES[number]) ? initialSettings.website.timeZone : "UTC"} aria-invalid={!!errors.time_zone} aria-describedby={errors.time_zone ? "website-time_zone-error" : undefined} className={inputCls}>
                  {TIME_ZONES.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
                </select>
              </Field>
            </div>
          </div>

          <div className={cardCls}>
            <SectionHeading number="04" title="Maintenance mode" note="Temporarily pause visitor pages while keeping Admin and sign-in routes accessible." />
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input type="checkbox" name="maintenance_enabled" value="true" checked={maintenanceEnabled} onChange={(event) => setMaintenanceEnabled(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600" />
              <span><span className="block text-sm font-semibold text-slate-900">Enable maintenance mode</span><span className="mt-0.5 block text-xs leading-5 text-slate-600">Visitors receive a maintenance page; API requests receive HTTP 503. Admin, authentication and scheduled announcement routes remain available.</span></span>
            </label>
            <div className="mt-4">
              <Field name="maintenance_message" label="Visitor message" error={errors.maintenance_message}>
                <textarea id="website-maintenance_message" name="maintenance_message" rows={2} maxLength={300} defaultValue={initialSettings.maintenance.message} aria-invalid={!!errors.maintenance_message} aria-describedby={errors.maintenance_message ? "website-maintenance_message-error" : undefined} className={inputCls} />
              </Field>
            </div>
            {maintenanceEnabled ? (
              <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-amber-900">
                <input type="checkbox" name="confirm_maintenance" value="true" aria-invalid={!!errors.confirm_maintenance} aria-describedby={errors.confirm_maintenance ? "website-confirm_maintenance-error" : undefined} className="mt-0.5 h-4 w-4 rounded border-amber-400" />
                <span>I understand that public visitor pages will be unavailable until maintenance mode is switched off.</span>
              </label>
            ) : <input type="hidden" name="confirm_maintenance" value="false" />}
            <FieldError id="website-confirm_maintenance-error" text={errors.confirm_maintenance} />
          </div>

          <div className={cardCls}>
            <SectionHeading number="05" title="Public announcement" note="A compact site-wide notice. Scheduled and audience-targeted posts remain in the existing Announcement Centre." />
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input type="checkbox" name="public_announcement_enabled" value="true" checked={announcementEnabled} onChange={(event) => setAnnouncementEnabled(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600" />
              <span><span className="block text-sm font-semibold text-slate-900">Show public announcement banner</span><span className="mt-0.5 block text-xs leading-5 text-slate-600">Displayed above site content until disabled or replaced.</span></span>
            </label>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field name="public_announcement_title" label="Announcement title" error={errors.public_announcement_title}>
                <input id="website-public_announcement_title" name="public_announcement_title" maxLength={100} defaultValue={initialSettings.announcement.title} aria-invalid={!!errors.public_announcement_title} aria-describedby={errors.public_announcement_title ? "website-public_announcement_title-error" : undefined} className={inputCls} />
              </Field>
              <Field name="public_announcement_link_label" label="Optional link label" error={errors.public_announcement_link_label}>
                <input id="website-public_announcement_link_label" name="public_announcement_link_label" maxLength={40} defaultValue={initialSettings.announcement.linkLabel} placeholder="Learn more" aria-invalid={!!errors.public_announcement_link_label} aria-describedby={errors.public_announcement_link_label ? "website-public_announcement_link_label-error" : undefined} className={inputCls} />
              </Field>
            </div>
            <div className="mt-4">
              <Field name="public_announcement_message" label="Announcement message" error={errors.public_announcement_message}>
                <textarea id="website-public_announcement_message" name="public_announcement_message" rows={2} maxLength={280} defaultValue={initialSettings.announcement.message} aria-invalid={!!errors.public_announcement_message} aria-describedby={errors.public_announcement_message ? "website-public_announcement_message-error" : undefined} className={inputCls} />
              </Field>
            </div>
            <div className="mt-4">
              <Field name="public_announcement_link_url" label="Optional link URL" error={errors.public_announcement_link_url}>
                <input id="website-public_announcement_link_url" name="public_announcement_link_url" maxLength={500} defaultValue={initialSettings.announcement.linkUrl} placeholder="/account/help or https://…" aria-invalid={!!errors.public_announcement_link_url} aria-describedby={errors.public_announcement_link_url ? "website-public_announcement_link_url-error" : undefined} className={inputCls} />
              </Field>
            </div>
            {announcementEnabled ? (
              <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-700">
                <input type="checkbox" name="confirm_public_announcement" value="true" aria-invalid={!!errors.confirm_public_announcement} aria-describedby={errors.confirm_public_announcement ? "website-confirm_public_announcement-error" : undefined} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>I have reviewed this message and confirm it is ready to be shown publicly.</span>
              </label>
            ) : <input type="hidden" name="confirm_public_announcement" value="false" />}
            <FieldError id="website-confirm_public_announcement-error" text={errors.confirm_public_announcement} />
          </div>

          <div className={cardCls}>
            <SectionHeading number="06" title="Change record" note="A short reason is saved with each settings change in the append-only Admin Activity Log." />
            <Field name="reason" label="Reason for this update" error={errors.reason}>
              <textarea id="website-reason" name="reason" rows={2} required minLength={10} maxLength={500} placeholder="For example: Update public support details and maintenance notice." aria-invalid={!!errors.reason} aria-describedby={errors.reason ? "website-reason-error" : undefined} className={inputCls} />
            </Field>
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="max-w-xl text-xs leading-5 text-slate-600">All six settings are saved atomically. Invalid input or a database permission failure leaves the previous configuration unchanged.</p>
          <div className="flex min-w-48 flex-col gap-2">
            <Message state={state} />
            <SubmitButton pending="Saving configuration…" disabled={loadError}>Save website settings</SubmitButton>
          </div>
        </div>
      </form>
    </div>
  );
}
