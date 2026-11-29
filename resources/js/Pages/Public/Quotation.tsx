import { Head, useForm } from '@inertiajs/react';
import { CheckCheck, Copy, Download, Percent } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import '../../../css/quotation.css';
import type { SiteTenant } from '../../Components/GuestShell';

/*
 * EAJ's quotation for the all-inclusive package, laid out as three A4 sheets in EAJ's own brand (navy and crimson)
 * so it prints or saves to PDF exactly as it looks. Prices, the client, the quotation number and dates come from
 * config/quotation.php; nothing here changes what anyone is charged.
 */

type PackageDiscount = { percent: number; amount: number; label: string; valid_until: string | null };
type QuotationDocument = {
  number: string;
  issued: string;
  valid_until: string;
  prepared_by: string;
  prepared_by_title: string;
};
type PackageOffer = {
  price: number;
  setup_fee: number;
  units: number;
  extra_unit_price: number;
  max_percent: number;
  discount: PackageDiscount | null;
  client: { name: string; business: string } | null;
  document?: QuotationDocument;
  can_discount?: boolean;
};

const FALLBACK_OFFER: PackageOffer = {
  price: 5499,
  setup_fee: 10000,
  units: 15,
  extra_unit_price: 199,
  max_percent: 0,
  discount: null,
  client: null,
};
const OFFER_DAYS = [7, 14, 30, 60] as const;
const SHEETS = 3;

const peso = (amount: number) => `₱${amount.toLocaleString('en-PH')}`;

const BENEFITS = [
  {
    title: 'Prevent double bookings',
    body: 'Rooms, halls and the whole-resort package share one availability check. Once a date is taken, a second booking is refused, even if two people try at once.',
  },
  {
    title: 'Take bookings on your own website',
    body: 'Guests see open dates, choose rooms or a hall and send a request. They upload the downpayment receipt and you confirm it in one place.',
  },
  {
    title: 'Run the resort from check-in to check-out',
    body: 'Check guests in and out, charge store items to their room and assign cleaning. Staff use their own logins, with checklists and photos.',
  },
  {
    title: 'Know where your money is',
    body: 'Track what guests owe, what you received and what you spent, with income and occupancy reports ready to open.',
  },
];

/** Only what the system does today; the same list as the PDF sent to the client. */
const MODULE_GROUPS: { title: string; items: string[] }[] = [
  {
    title: 'Resort website',
    items: [
      'Your own site for rooms, events, amenities and gallery',
      'Edit text, photos, branding and contact details yourself',
      'Guest reviews, shown only after you approve them',
      'Hosting and your own domain',
    ],
  },
  {
    title: 'Online booking for guests',
    items: [
      'Overnight stays, events and the whole-resort package',
      'Several rooms and halls in one request',
      'Taken dates and the total price shown before sending',
      'Google sign-in and a My Bookings page',
    ],
  },
  {
    title: 'Reservations and calendar',
    items: [
      'Schedule, unit board and month views of every unit',
      'Requests and unpaid holds that expire on their own',
      'Walk-in, phone and group bookings, by source',
      'Stay extensions, rechecked against availability',
      'Block a unit’s dates for repairs or owner use',
    ],
  },
  {
    title: 'Check-in to check-out',
    items: [
      'Today’s arrivals, departures and balances at a glance',
      'Check-in refused while the last guest is still in the unit',
      'Room charges must be settled before check-out',
      'Warning when a guest leaves with an unpaid balance',
      'Daily front-desk report as PDF or CSV',
    ],
  },
  {
    title: 'Payments and downpayments',
    items: [
      'Downpayment you set, adjustable per booking',
      'GCash, Maya and bank transfer, with your QR code',
      'Guests upload receipts; you approve or reject them',
      'Cash and partial payments recorded per booking',
    ],
  },
  {
    title: 'Rates, promos and add-ons',
    items: [
      'Weekday and weekend rates for each unit',
      'Holiday and peak-season rates with minimum nights',
      'Promo codes, and weekly or monthly stay discounts',
      'Add-ons, extra-guest fees and cleaning fees',
    ],
  },
  {
    title: 'Point of sale',
    items: [
      'Sell food, drinks and extras, with printed receipts',
      'Charge purchases to a checked-in guest’s room',
      'Stock tracking with low-stock alerts',
      'Daily sales totals by payment method',
    ],
  },
  {
    title: 'Cleaning and staff tasks',
    items: [
      'A cleaning task for every check-out',
      'Assign staff, or add other tasks with a due time',
      'Checklists and finished-room photos',
      'Staff clock in and out, with attendance review',
    ],
  },
  {
    title: 'Guest emails',
    items: [
      'Request, payment, confirmation and reminder emails',
      'Your own wording for every message',
      'Failed emails retried automatically',
    ],
  },
  {
    title: 'Reports and expenses',
    items: [
      'Income, expenses and net, with a monthly target',
      'Occupancy, average rate and earnings per unit',
      'Booking source report, and bookings export to CSV',
    ],
  },
  {
    title: 'Customers',
    items: [
      'Guest records with booking history',
      'Contact details saved from every booking',
      'Block a guest from booking again',
    ],
  },
  {
    title: 'Team, security and data',
    items: ['Owner, manager and staff access levels', 'Log of important actions', 'Data backup you can download'],
  },
];

const GROWTH: { request: string; covers: string; cost: string; tone?: 'accent' }[] = [
  {
    request: 'Module customization',
    covers: 'Adjustments to the features, workflows and layouts of any module included in this quotation',
    cost: 'No extra cost',
    tone: 'accent',
  },
  {
    request: 'Minor feature additions',
    covers:
      'Small features outside this quotation, limited to two development hours per month. Unused hours do not accumulate.',
    cost: 'Included allowance',
    tone: 'accent',
  },
  {
    request: 'Major new modules',
    covers: 'Large modules requiring significant development, priced separately and approved by you before work begins',
    cost: 'Separate quotation',
  },
];

const STEPS = [
  { title: 'Sign and pay', body: 'Sign this quotation below and pay the one-time setup fee.' },
  { title: 'Set up', body: 'We set up your hosting, domain, rooms, halls, rates, emails and staff accounts.' },
  { title: 'Train', body: 'We walk you and your staff through how to use the system.' },
  { title: 'Go live', body: 'Guests book on your website and your team runs the resort in the system.' },
];

export default function Quotation({
  package: offer = FALLBACK_OFFER,
}: {
  /** Sent by the server for the site menu; the quotation is a standalone EAJ document and doesn't use it. */
  tenant?: SiteTenant;
  package?: PackageOffer;
}) {
  const [copied, setCopied] = useState(false);
  const { discount, client, document: doc } = offer;
  const monthly = offer.price - (discount?.amount ?? 0);
  const perDay = Math.round(monthly / 30);
  const recipient = client ? client.name : 'Prospective client';

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt('Copy this quotation link', window.location.href);
    }
  }

  const terms = [
    'All prices are in Philippine pesos.',
    `The ${peso(offer.setup_fee)} setup fee is paid on signing and includes setup, hosting, the domain, and yearly renewal while subscribed.`,
    `The ${peso(monthly)} monthly fee starts at go-live, covers up to ${offer.units} units, and adds ${peso(offer.extra_unit_price)} per additional unit per month.`,
    'A unit is any room, house, hall or whole-resort package that guests can book.',
    'The monthly price is fixed for the first 12 months. Later changes require 30 days’ written notice.',
    'Remote support, maintenance, security updates, and reasonable troubleshooting are included.',
    'Guests pay the resort directly. Payments are verified by your staff; automatic online card or e-wallet charging is not included.',
    'External-platform reservations are entered manually; automatic channel synchronization is not included.',
    'Either party may cancel with 30 days’ written notice. The client may request a data export before termination.',
    'Payments over 3 days late may suspend admin access and online booking until paid; the public website stays online and the data is kept.',
    ...(discount
      ? [
          `${discount.label}: ${discount.percent}% (${peso(discount.amount)}) off the monthly price${discount.valid_until ? `, when accepted by ${discount.valid_until}` : ''}.`,
        ]
      : []),
    ...(doc ? [`This quotation is valid until ${doc.valid_until}.`] : []),
  ];

  return (
    <div className="eq print-area">
      <Head title={client && doc ? `Quotation ${doc.number} · ${client.business}` : 'Pricing · EAJ Web Development'}>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Montserrat:wght@600;700;800&display=swap"
        />
      </Head>

      <div className="eq-toolbar no-print">
        <div className="eq-toolbar-title">
          <img src="/images/eaj/eaj-mark-light.png" alt="" width={400} height={242} />
          <span>
            <strong>{doc && client ? `Quotation ${doc.number}` : 'EAJ pricing'}</strong>
            <small>{client ? client.business : 'Monthly package'}</small>
          </span>
        </div>
        <div className="eq-toolbar-actions">
          <button type="button" className="eq-btn eq-btn-ghost" onClick={copyLink}>
            {copied ? <CheckCheck size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copied ? 'Link copied' : 'Copy link'}
          </button>
          <button type="button" className="eq-btn eq-btn-primary" onClick={() => window.print()}>
            <Download size={16} aria-hidden="true" /> Save as PDF
          </button>
        </div>
      </div>

      {offer.can_discount && offer.max_percent > 0 && <DiscountPanel offer={offer} />}

      <main className="eq-sheets">
        {/* ── Page 1: who, what, and what it costs ── */}
        <Sheet page={1} number={doc?.number}>
          <header className="eq-head">
            <img
              className="eq-logo"
              src="/images/eaj/eaj-logo.png"
              alt="EAJ Web Development Services"
              width={880}
              height={612}
            />
            <div className="eq-head-meta">
              <h1>QUOTATION</h1>
              <dl>
                {doc && client && (
                  <div>
                    <dt>Quotation no.</dt>
                    <dd>{doc.number}</dd>
                  </div>
                )}
                {doc && (
                  <>
                    <div>
                      <dt>Date</dt>
                      <dd>{doc.issued}</dd>
                    </div>
                    <div>
                      <dt>Valid until</dt>
                      <dd>{doc.valid_until}</dd>
                    </div>
                  </>
                )}
              </dl>
            </div>
          </header>

          <section className="eq-parties" aria-label="Parties">
            <div>
              <p className="eq-eyebrow">Prepared for</p>
              <p className="eq-party-name">{recipient}</p>
              <p className="eq-party-role">{client ? client.business : 'Resort or property owner'}</p>
            </div>
            <div>
              <p className="eq-eyebrow">Prepared by</p>
              <p className="eq-party-name">{doc?.prepared_by ?? 'EAJ Web Development Services'}</p>
              <p className="eq-party-role">{doc?.prepared_by_title ?? 'Booking systems for resorts and stays'}</p>
            </div>
          </section>

          <section className="eq-hero" aria-labelledby="eq-package-title">
            <div className="eq-hero-copy">
              <p className="eq-eyebrow eq-eyebrow-light">Monthly package</p>
              <h2 id="eq-package-title">Resort Booking and Management System</h2>
              <p>One system to run your resort, from the guest’s online request to check-out and the monthly report.</p>
            </div>
            <div className="eq-hero-price">
              {discount && <s className="eq-hero-was">{peso(offer.price)}</s>}
              <p>
                <strong>{peso(monthly)}</strong>
                <span>/ month</span>
              </p>
              {discount && (
                <p className="eq-hero-line">
                  <em>
                    {discount.label} · {discount.percent}% off
                  </em>
                </p>
              )}
              <p className="eq-hero-line">
                Up to {offer.units} units. <em>+{peso(offer.extra_unit_price)}</em> / month per additional unit.
              </p>
              <p className="eq-hero-line">
                <em>{peso(offer.setup_fee)}</em> one-time setup fee, with hosting and domain.
              </p>
            </div>
          </section>

          <section className="eq-block" aria-labelledby="eq-benefits-title">
            <h2 id="eq-benefits-title" className="eq-h2">
              What this changes for your business
            </h2>
            <div className="eq-benefits">
              {BENEFITS.map(benefit => (
                <article key={benefit.title}>
                  <h3>{benefit.title}</h3>
                  <p>{benefit.body}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="eq-block" aria-labelledby="eq-cost-title">
            <h2 id="eq-cost-title" className="eq-h2">
              What it costs
            </h2>
            <div className="eq-stats">
              <div>
                <strong>{peso(perDay)}</strong>
                <span>about what the monthly package costs per day</span>
              </div>
              <div>
                <strong>{offer.units} units</strong>
                <span>included in the monthly price</span>
              </div>
              <div>
                <strong>Unlimited</strong>
                <span>staff accounts, at no extra cost per person</span>
              </div>
            </div>
            <table className="eq-table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Details</th>
                  <th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                <CostRow item="One-time setup" details="Full system setup, with hosting and your own domain">
                  {peso(offer.setup_fee)} one time
                </CostRow>
                <CostRow item="System package" details={`All modules on page 2, for up to ${offer.units} units`}>
                  {peso(offer.price)} / month
                </CostRow>
                {discount && (
                  <CostRow
                    item={discount.label}
                    details={`${discount.percent}% off the monthly price${discount.valid_until ? `, accepted by ${discount.valid_until}` : ''}`}
                    tone="accent"
                  >
                    −{peso(discount.amount)} / month
                  </CostRow>
                )}
                <CostRow item="Yearly domain renewal" details="Paid by us, so you never have to renew it" tone="accent">
                  Included
                </CostRow>
                <CostRow
                  item="Automatic branded emails"
                  details="Sent to guests automatically, with your branding"
                  tone="accent"
                >
                  Included
                </CostRow>
                <CostRow item="Daily data backup" details="Your database saved every night" tone="accent">
                  Included
                </CostRow>
                <CostRow item="Additional units" details={`Only if you go beyond ${offer.units} units`}>
                  +{peso(offer.extra_unit_price)} / unit / month
                </CostRow>
              </tbody>
            </table>
          </section>
        </Sheet>

        {/* ── Page 2: everything in the package ── */}
        <Sheet page={2} number={doc?.number} recipient={recipient}>
          <section aria-labelledby="eq-modules-title">
            <h2 id="eq-modules-title" className="eq-h2">
              Everything included in your package
            </h2>
            <p className="eq-lead">
              Every module below comes with the monthly price, and works on a phone as well as a computer.
            </p>
            <div className="eq-modules">
              {MODULE_GROUPS.map(group => (
                <div key={group.title}>
                  <h3>{group.title}</h3>
                  <ul className="eq-bullets">
                    {group.items.map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </Sheet>

        {/* ── Page 3: growth, getting started, terms, signatures ── */}
        <Sheet page={3} number={doc?.number} recipient={recipient}>
          <section aria-labelledby="eq-growth-title">
            <h2 id="eq-growth-title" className="eq-h2">
              The system grows with your business
            </h2>
            <p className="eq-lead">
              Your business will change, and your system should change with it. Customizing what you have costs nothing
              extra.
            </p>
            <table className="eq-table eq-table-growth">
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">What it covers</th>
                  <th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                {GROWTH.map(row => (
                  <CostRow key={row.request} item={row.request} details={row.covers} tone={row.tone}>
                    {row.cost}
                  </CostRow>
                ))}
              </tbody>
            </table>
          </section>

          <section className="eq-block" aria-labelledby="eq-start-title">
            <h2 id="eq-start-title" className="eq-h2">
              How we get started
            </h2>
            <ol className="eq-steps">
              {STEPS.map((step, i) => (
                <li key={step.title}>
                  <span className="eq-step-no">{i + 1}</span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </section>

          <section className="eq-block" aria-labelledby="eq-terms-title">
            <h2 id="eq-terms-title" className="eq-h2">
              Terms
            </h2>
            <ul className="eq-terms">
              {terms.map(term => (
                <li key={term}>{term}</li>
              ))}
            </ul>
          </section>

          <section className="eq-block eq-accept" aria-labelledby="eq-accept-title">
            <h2 id="eq-accept-title" className="eq-h2">
              Acceptance
            </h2>
            <p className="eq-lead">
              By signing below, the client accepts this quotation and the package described in it.
            </p>
            <div className="eq-signatures">
              <div>
                <strong>{recipient}</strong>
                <span>Client · Signature and date</span>
              </div>
              <div>
                <strong>{doc?.prepared_by ?? 'EAJ Web Development Services'}</strong>
                <span>Lead Developer · Signature and date</span>
              </div>
            </div>
          </section>
        </Sheet>
      </main>
    </div>
  );
}

/** One A4 page: pages after the first get the small mark and who it's for; every page gets the footer. */
function Sheet({
  page,
  number,
  recipient,
  children,
}: {
  page: number;
  number?: string;
  recipient?: string;
  children: ReactNode;
}) {
  return (
    <article className="eq-sheet" aria-label={`Page ${page} of ${SHEETS}`}>
      {page > 1 && (
        <header className="eq-sheet-head">
          <img src="/images/eaj/eaj-logo.png" alt="EAJ Web Development Services" width={880} height={612} />
          {recipient && <span>Prepared for {recipient}</span>}
        </header>
      )}
      <div className="eq-sheet-body">{children}</div>
      <footer className="eq-sheet-foot">
        <span>EAJ Web Development Services{number ? ` · Quotation ${number}` : ''}</span>
        <span>
          Page {page} of {SHEETS}
        </span>
      </footer>
    </article>
  );
}

function CostRow({
  item,
  details,
  tone,
  children,
}: {
  item: string;
  details: string;
  tone?: 'accent';
  children: ReactNode;
}) {
  return (
    <tr>
      <th scope="row">{item}</th>
      <td>{details}</td>
      <td className={tone === 'accent' ? 'eq-cost eq-cost-accent' : 'eq-cost'}>{children}</td>
    </tr>
  );
}

/**
 * The platform owner's discount controls (never printed, never shown to customers). Applying opens a signed link
 * with the discount on the monthly price; that link is what "Copy link" then copies for the customer.
 */
function DiscountPanel({ offer }: { offer: PackageOffer }) {
  const form = useForm({
    percent: offer.discount?.percent ?? 0,
    label: offer.discount?.label ?? 'Discount',
    days: 14 as number,
  });
  const percent = Math.min(Math.max(0, Math.round(Number(form.data.percent) || 0)), offer.max_percent);
  const amount = Math.round((offer.price * percent) / 100);
  const quick = [5, 10, 15, 20, 25].filter(p => p <= offer.max_percent);

  function apply(e: FormEvent) {
    e.preventDefault();
    form.transform(data => ({ ...data, percent }));
    form.post('/quotation/discount', { preserveScroll: true });
  }

  function remove() {
    form.transform(data => ({ ...data, percent: 0 }));
    form.post('/quotation/discount', { preserveScroll: true, onSuccess: () => form.setData('percent', 0) });
  }

  return (
    <form className="eq-owner no-print" onSubmit={apply} aria-labelledby="eq-owner-title">
      <p id="eq-owner-title" className="eq-owner-title">
        <Percent size={14} aria-hidden="true" /> Discount <span>Only you see this panel</span>
      </p>
      <div className="eq-owner-row">
        <div className="eq-owner-quick" role="group" aria-label="Quick discount">
          {quick.map(p => (
            <button
              key={p}
              type="button"
              aria-pressed={percent === p}
              className={percent === p ? 'is-active' : ''}
              onClick={() => form.setData('percent', p)}
            >
              {p}%
            </button>
          ))}
        </div>
        <label className="eq-owner-field eq-owner-percent">
          <span>Percent off monthly</span>
          <span className="eq-owner-input">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={offer.max_percent}
              step={1}
              value={form.data.percent}
              onChange={e => form.setData('percent', e.target.value === '' ? 0 : Number(e.target.value))}
              aria-describedby="eq-owner-preview"
            />
            <b>%</b>
          </span>
        </label>
        <label className="eq-owner-field">
          <span>Shown as</span>
          <input maxLength={60} value={form.data.label} onChange={e => form.setData('label', e.target.value)} />
        </label>
        <label className="eq-owner-field">
          <span>Valid for</span>
          <select value={form.data.days} onChange={e => form.setData('days', Number(e.target.value))}>
            {OFFER_DAYS.map(d => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="eq-owner-row eq-owner-foot">
        <p id="eq-owner-preview" className="eq-owner-preview" aria-live="polite">
          {peso(offer.price)} − {peso(amount)} = <strong>{peso(offer.price - amount)}</strong> / month · up to{' '}
          {offer.max_percent}%
        </p>
        <div className="eq-owner-actions">
          {offer.discount && (
            <button type="button" className="eq-btn eq-btn-ghost" disabled={form.processing} onClick={remove}>
              Remove discount
            </button>
          )}
          <button type="submit" className="eq-btn eq-btn-accent" disabled={form.processing}>
            {form.processing ? 'Applying…' : percent > 0 ? `Apply ${percent}% discount` : 'Show full price'}
          </button>
        </div>
      </div>
      {Object.values(form.errors)[0] && (
        <p role="alert" className="eq-owner-error">
          {Object.values(form.errors)[0]}
        </p>
      )}
      {offer.discount && (
        <p className="eq-owner-hint">
          {offer.discount.percent}% off is on this quotation. Use “Copy link” and send that link to the client.
        </p>
      )}
    </form>
  );
}
