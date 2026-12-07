# Journeys

Everything a person can do in EboxSecure, grouped by who does it and where. `/bloom-sweep` drives every line. Each journey names the contract (SOW) milestone it proves, so the client report can be traced back to what was promised. If a route or screen exists in the code and is not here, add it.

Actors are the seeded test users (`bloom/README.md`). "Try to break it" for every journey: empty and malformed input, doing it twice, doing it as the wrong person.

## Marketing site (`browse --app marketing`)

| Id | Journey | SOW milestone |
|---|---|---|
| K-01 | Home page loads; every nav link and footer link opens a real page (about, for customers, for businesses, pricing, locations, partners, FAQ, contact, integration, privacy, terms) | Landing Page |
| K-02 | Pricing page shows all four plans, monthly and yearly, and "Get started" leads to the customer sign-up | Landing Page: Pricing page |
| K-03 | Contact form: required fields enforced, bad email refused, a valid message is accepted and confirmed | Landing Page: Contact form routing to email |
| K-04 | Store integration request form: validation, submit, confirmation | Landing Page: request integration with a store |
| K-05 | Locations page lists real locations | Landing Page |
| K-06 | Phone-size layout (`--mobile-viewport`) of every page: nothing cut off, menu opens | Full Application Redesign: responsive web |

## Customer website (`browse --app web`)

| Id | Journey | Actor | SOW milestone |
|---|---|---|---|
| W-01 | Sign up with email and password, verify email (code 424242), land on payment | new identity | Authentication: sign-up / sign-in |
| W-02 | Choose a plan, monthly or yearly, pay with a test card, return to the app as a subscriber | newcomer | Subscriptions: pay monthly or yearly |
| W-03 | Declined card and 3-D Secure card at checkout are handled | newcomer | Subscriptions: payment processing |
| W-04 | Onboarding: portrait photo (webcam, and the phone-upload link), address, finish to the dashboard | newcomer after W-02 | Authentication: photo during onboarding |
| W-05 | Sign in, sign out, wrong password refused, forgot password (code 424242) | customerA | Authentication: reset password |
| W-06 | Dashboard: orders in every state (not arrived, ready, overdue, picked up) with correct location, carrier, tracking | customerA | Package Management: view orders, order history |
| W-07 | Pickup QR code opens for a ready order; not offered for picked-up or not-arrived orders | customerA | Pickup: QR code |
| W-08 | Virtual address: create, view, copy | customerB / newcomer | Package Management: virtual address |
| W-09 | Locations: search, view details and hours, add favourite, set primary, remove; plan limit on favourites | customerA, customerB | Location Management |
| W-10 | Trusted contacts: invite an existing customer, invite a non-user by email, accept, remove, cancel a sent invitation | customerA + customerB | Trusted Contact Management |
| W-11 | Share an order with a trusted contact; contact sees it; revoke | customerA + customerB | Trusted Contact Management: share, revoke |
| W-12 | Notifications list: delivered, picked up, overdue, shared; mark read; opening one goes to the right order | customerA | Notifications |
| W-13 | Notification preferences: email, SMS, push toggles save and persist | customerA | Notifications: preferences |
| W-14 | Settings: account details edit, change password, delete-account request | customerA | Client web application |
| W-15 | Subscription: see current plan, upgrade (immediate), downgrade (next cycle, cancellable), switch monthly/yearly, cancel, reactivate | customerA | Subscriptions: change plan, cancel, reactivate |
| W-16 | Billing portal opens with card and invoices; usage page shows allowance and overdue fees | customerA | Subscriptions: payment methods, usage and metering |
| W-17 | Isolation: customerB cannot see, share or get a QR for customerA's order, by URL or API | customerB | Security |
| W-18 | Unpaid customer is sent to payment; un-onboarded is sent to onboarding; neither sees orders | newcomer | Subscriptions: access |
| W-19 | Phone-size layout of every page | all | Full Application Redesign: responsive web |

## Admin portal (`browse --app admin`)

| Id | Journey | Actor | SOW milestone |
|---|---|---|---|
| A-01 | Sign in for each role; wrong password refused; sign out | corporate, manager, associate | Authentication: admin sign-in, roles |
| A-02 | Dashboard and analytics for corporate, with export | corporate | Analytics dashboard |
| A-03 | Orders: list, search, filter by status, sort, open details, add a comment | corporate, associate | Order Management |
| A-04 | Pickup desk: valid customer QR shows photo and order, mark picked up; wrong location, invalid code and reused code refused; trusted contact pickup | associate + customerA (QR from W-07 or the app) | Pickup: QR verification |
| A-05 | Overdue pickup applies the late fee to the order owner | associate + customerA overdue order | Subscriptions: overdue holding fee |
| A-06 | Customers: list, search, details, notes, comments | corporate | Customer Management |
| A-07 | Employees: list, details, invite an employee or admin, validation, revoke an invite, the invitee can sign in | corporate, manager | Employee Management |
| A-08 | Locations: list, create (corporate only), edit details and hours, notes | corporate | Location Management |
| A-09 | Carriers: list, create, edit | corporate | Carrier Management |
| A-10 | Role limits: associate and manager see only their location; associate cannot edit locations or invite; associateB cannot see location 1's orders or customers, by URL or API | associate, associateB, manager | Admin roles |
| A-11 | Package scan-in through the API the scanner uses: match by virtual address, by name; duplicate, wrong address, unknown virtual address handled; customer notified | associate | Package Management: scanning and matching |
| A-12 | Phone and tablet layout of every page | corporate | Full Application Redesign: responsive web |

## Customer app (`mobile --app customer`, iOS and Android)

| Id | Journey | Actor | SOW milestone |
|---|---|---|---|
| M-01 | Launch, sign in, wrong password refused, forgot password, two-step code sign-in, sign out | customerA | Authentication |
| M-02 | Orders list scrolls to the last order; every state shown correctly | customerA | Package Management |
| M-03 | Order details: number, location, carrier, tracking, dates; no internal IDs | customerA | Package Management |
| M-04 | Pickup QR code opens for a ready order and is accepted at the admin pickup desk | customerA + associate | Pickup: QR code |
| M-05 | Share an order with a trusted contact and revoke | customerA + customerB | Trusted Contact Management |
| M-06 | Locations: list, details, favourite, remove | customerA | Location Management |
| M-07 | Notifications: list, open one to the right order | customerA | Notifications |
| M-08 | Profile, notification preferences, manage security (add phone, two-step) | customerA | Client mobile application |
| M-09 | Trusted contacts: invite, accept, remove, cancel an invitation | customerA + customerB | Trusted Contact Management |
| M-10 | Delete-account request | customerA | Client mobile application |
| M-11 | Customer without a subscription sees what they can and cannot do | newcomer | Subscriptions: access |
| M-12 | Virtual address create and view | customerB | Package Management: virtual address |

## Scanner app (`mobile --app scanner`, iOS and Android)

| Id | Journey | Actor | SOW milestone |
|---|---|---|---|
| S-01 | Sign in as an employee; a customer account is refused; sign out | associate | Authentication |
| S-02 | Scanner screen opens, camera permission prompt; capture (no camera on the simulator: record the behavior) | associate | Package Management: scanning |

## Shopify checkout

| Id | Journey | SOW milestone |
|---|---|---|
| P-01 | Checkout on the Plus development store, pick an Ebox location, place the order; the order appears for the customer and the location | Shopify Integration |

Shopify runs against the deployed QA site only (the dev store is connected to QA), so P-01 is checked with `browse --target qa` and is otherwise NOT CHECKED locally.
