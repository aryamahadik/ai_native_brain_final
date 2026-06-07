# Stripe — API Data Schema

> **What Stripe is.** Stripe is a global payments platform for internet businesses. It processes charges, manages subscriptions, invoices customers, tracks payouts, and exposes a webhook/event system for every state change. The REST API base URL is `https://api.stripe.com/v1`; API versions are date-stamped (e.g., `2022-11-15`, `2024-06-20`) and pinned per request via the `Stripe-Version` header. Authentication is HTTP Basic Auth with the secret key as the username and an empty password (`-u sk_…:`). All amounts are in the **smallest currency unit** (cents for USD, pence for GBP, etc.) as integers. Timestamps are **Unix epoch seconds** (integers), not ISO strings. The core object model: a **Customer** has payment sources and can own **Subscriptions** (which generate **Invoices**); standalone one-off payments are **Charges** (linked to a PaymentIntent from 2019+); every mutation emits an **Event** (webhook payload, 30-day retention); every fund movement creates a **BalanceTransaction**; **Products** are what you sell, **Prices** define how much and how often.

---

## customers — `GET https://api.stripe.com/v1/customers`

A Customer object represents a buyer in your system. It stores billing information, payment sources, current balance/credit, and links to all their subscriptions and invoices. Customers are the primary cross-object anchor: charges, invoices, and subscriptions all reference `customer`.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier for the customer | no | Prefix `cus_` | Primary key; stable forever |
| `object` | string | Object type discriminator | no | Always `"customer"` | |
| `address` | object | Customer's billing address | yes | See `customers.address` sub-table | Null if not set |
| `balance` | integer | Current customer balance in the account's default currency | no | Cents (or smallest unit); negative = credit applied to next invoice; positive = amount owed | |
| `business_name` | string | Customer's business name | yes | Max 150 characters | |
| `cash_balance` | object | Funds held by Stripe on behalf of this customer (expandable) | yes | See `customers.cash_balance` sub-table | Only present for customers using Stripe Cash Balance |
| `created` | integer | Unix timestamp of customer creation | no | Unix epoch seconds | |
| `currency` | string | Three-letter ISO 4217 code for the customer's billing currency | yes | e.g., `"usd"`, `"eur"` | Null until first payment; once set on an invoice it cannot be changed |
| `customer_account` | string | ID of the Account object representing this customer (Connect only) | yes | Prefix `acct_` | |
| `default_source` | string | ID of the default payment source (expandable to full source object) | yes | Prefix `card_`, `ba_`, etc. | Expandable |
| `delinquent` | boolean | Whether the customer's most recent invoice has failed to collect | yes | `true` / `false` | Null until invoices exist; `true` means payment is outstanding |
| `description` | string | Arbitrary description string for display in dashboard | yes | Max 5,000 characters | Not shown to customer |
| `discount` | object | The currently active coupon discount | yes | See `customers.discount` sub-table | Null if no active discount |
| `email` | string | Customer's email address | yes | Valid email format | Used for receipts; max 512 characters |
| `individual_name` | string | Customer's individual name | yes | Max 150 characters | |
| `invoice_credit_balance` | object | Balances across all currencies for credit notes | no | Hash of currency → integer | Keys are ISO 4217 currency codes |
| `invoice_prefix` | string | Prefix used on invoice numbers for this customer | yes | e.g., `"0759376C"` | Automatically generated if not provided |
| `invoice_settings` | object | Default invoice settings for this customer | no | See `customers.invoice_settings` sub-table | Always present, fields inside may be null |
| `livemode` | boolean | Whether this object exists in live mode | no | `true` = live, `false` = test | |
| `metadata` | object | Arbitrary key-value pairs for storing structured data | no | Keys max 40 chars, values max 500 chars, max 50 pairs | Empty `{}` if unused |
| `name` | string | Full name or business name | yes | Max 256 characters | |
| `next_invoice_sequence` | integer | Suffix used to generate the next invoice number | yes | Positive integer | Incremented automatically |
| `phone` | string | Customer's phone number | yes | | |
| `preferred_locales` | array of strings | Preferred languages for the customer, in order of preference | yes | BCP 47 language tags, e.g., `["en", "de"]` | |
| `shipping` | object | Mailing/shipping address that appears on invoices | yes | See `customers.shipping` sub-table | |
| `sources` | object | Legacy payment sources list (expandable) | yes | List object; `data[]` = Card / BankAccount objects | Deprecated for most new integrations; use PaymentMethods instead |
| `subscriptions` | object | Current subscriptions for this customer (expandable) | yes | List object; `data[]` = Subscription objects | Expandable |
| `tax_exempt` | string | Tax exemption status | no | `"none"`, `"exempt"`, `"reverse"` | |
| `tax_ids` | object | Customer's tax ID numbers (expandable) | yes | List object | |
| `test_clock` | string | ID of a test clock for testing billing scenarios | yes | Prefix `clock_` | Test mode only |

### customers.address (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `city` | string | City, district, suburb, town, or village | yes | |
| `country` | string | Two-letter ISO 3166-1 alpha-2 country code | yes | e.g., `"US"`, `"GB"` |
| `line1` | string | Address line 1 (street address, PO Box, company name) | yes | |
| `line2` | string | Address line 2 (apartment, suite, unit, building) | yes | |
| `postal_code` | string | ZIP or postal code | yes | |
| `state` | string | State, county, province, or region | yes | ISO 3166-2 subdivision code |

### customers.cash_balance (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `object` | string | Always `"cash_balance"` | no | |
| `available` | object | Hash of available cash balances by currency | yes | Keys = ISO 4217 codes, values = integers in smallest unit |
| `customer` | string | ID of the owning customer | no | Prefix `cus_` |
| `customer_account` | string | ID of Account representing the customer | yes | |
| `livemode` | boolean | Live vs. test mode | no | |
| `settings` | object | Cash balance reconciliation settings | no | See below |
| `settings.reconciliation_mode` | string | How funds are reconciled to payments | no | `"automatic"`, `"manual"` |
| `settings.using_merchant_default` | boolean | Whether using the merchant's default reconciliation mode | no | |

### customers.discount (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `id` | string | Discount object ID | no | Prefix `di_` |
| `object` | string | Always `"discount"` | no | |
| `checkout_session` | string | Checkout Session ID (only for payment-mode sessions) | yes | |
| `coupon` | object | The coupon applied (expandable) | no | See Coupon object |
| `customer` | string | Customer ID (expandable) | yes | Prefix `cus_` |
| `end` | integer | Discount end timestamp | yes | Null for `"once"` or `"forever"` duration coupons |
| `invoice` | string | Invoice the discount applies to | yes | Prefix `in_` |
| `invoice_item` | string | Invoice item the discount applies to | yes | Prefix `ii_` |
| `promotion_code` | string | Promotion code that was redeemed (expandable) | yes | |
| `start` | integer | Unix timestamp when the coupon was applied | no | |
| `subscription` | string | Subscription the discount applies to | yes | Prefix `sub_` |
| `subscription_item` | string | Subscription item the discount applies to | yes | |

### customers.invoice_settings (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `custom_fields` | array of objects | Default custom fields on invoices; each has `name` (string) and `value` (string) | yes | Null if none set |
| `default_payment_method` | string | Default payment method for invoices (expandable) | yes | Prefix `pm_` |
| `footer` | string | Default footer text on invoices | yes | |
| `rendering_options` | object | Default PDF rendering options | yes | |
| `rendering_options.amount_tax_display` | string | How tax is displayed on PDF line items | yes | |
| `rendering_options.template` | string | Invoice rendering template ID | yes | |

### customers.shipping (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `address` | object | Shipping address (same structure as `customers.address`) | no | |
| `name` | string | Recipient name | no | |
| `phone` | string | Recipient phone number (including extension) | yes | |

**Edge cases & exceptions (customers):**
- `balance` can be negative (credit) or positive (debt); it is applied automatically to the customer's next invoice. This is separate from `cash_balance` (physically held funds).
- `currency` is immutable once set via an invoice; there is no way to change a customer's currency without re-creating them.
- `delinquent` is `null` (not `false`) until the customer has had at least one invoice; it transitions to `true` when the most recent invoice remains unpaid after the due date.
- `sources` is the **legacy** payment source list (card/bank account objects). Modern integrations use **PaymentMethods** instead. `sources` may be empty for newer customers who pay via PaymentIntent + PaymentMethod flow.
- `subscriptions` and `sources` inside the customer response are **list objects** (not full arrays) — they have `has_more` and require a separate paginated fetch to get all items if `has_more=true`.
- `metadata` is 50 keys max; keys max 40 chars; values max 500 chars. Stripe silently truncates.
- The `test_clock` field only exists and is relevant in test mode.
- **Our stored subset:** our payloads contain only `id`, `object`, `metadata`, `balance`, `created`, `delinquent`, `name`, `currency`, `email` — the full API response includes ~25 additional fields that we are not capturing. balance_transactions, products, and prices streams are NOT currently stored in atmos_kg (only customers, charges, events, invoices, subscriptions).
- Customers/subscriptions/products/prices are `full_refresh` streams (no `updated_at` → mutations not tracked incrementally; only Events capture changes).

**Source:** https://docs.stripe.com/api/customers/object

---

## charges — `GET https://api.stripe.com/v1/charges`

A Charge represents an attempt to debit a payment source. It is the financial transaction record for a one-time or subscription payment. From 2019+, Stripe creates charges automatically from PaymentIntents; direct charge creation is legacy for most integrations but still the canonical record of what was collected. Charges are the primary revenue record and link to customers, refunds, disputes, and balance transactions.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `ch_` or `py_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"charge"` | |
| `amount` | integer | Amount attempted in smallest currency unit | no | e.g., cents for USD | |
| `amount_captured` | integer | Amount actually captured | no | Smallest currency unit | Can differ from `amount` if partially captured |
| `amount_refunded` | integer | Total refunded amount | no | Smallest currency unit | 0 if not refunded; equals `amount` if fully refunded |
| `application` | string | ID of the Connect application that created this charge (expandable) | yes | Prefix `ca_` | Connect only |
| `application_fee` | string | Application fee ID (expandable) | yes | Prefix `fee_` | Connect only |
| `application_fee_amount` | integer | Amount of application fee in smallest currency unit | yes | | Connect only |
| `balance_transaction` | string | ID of the balance transaction that describes the funds impact (expandable) | yes | Prefix `txn_` | Null for failed/uncaptured charges |
| `billing_details` | object | Billing info at time of transaction | no | See `charges.billing_details` | |
| `calculated_statement_descriptor` | string | The full statement descriptor shown to the cardholder | yes | | Computed from `statement_descriptor` + suffix |
| `captured` | boolean | Whether the charge has been captured | no | | `false` for auth-only; must be captured separately |
| `created` | integer | Unix timestamp of charge creation | no | Unix epoch seconds | Incremental cursor field |
| `currency` | string | Three-letter ISO currency code | no | e.g., `"usd"` | Lowercase |
| `customer` | string | ID of the customer (expandable) | yes | Prefix `cus_` | Null for guest checkout |
| `description` | string | Arbitrary description | yes | Max 1,000 characters | |
| `disputed` | boolean | Whether a dispute has been filed against this charge | no | | |
| `failure_balance_transaction` | string | Balance transaction for failed charge reversal (expandable) | yes | Prefix `txn_` | Only present on failed charges |
| `failure_code` | string | Error code explaining the charge failure | yes | See Stripe error codes, e.g., `"card_declined"`, `"insufficient_funds"`, `"expired_card"` | Null for successful charges |
| `failure_message` | string | Human-readable failure explanation | yes | | Null for successful charges |
| `fraud_details` | object | Fraud assessment info | yes | See `charges.fraud_details` | Null if not assessed |
| `invoice` | string | ID of the invoice this charge is for (expandable) | yes | Prefix `in_` | Null for non-subscription charges |
| `livemode` | boolean | Live vs. test mode | no | | |
| `metadata` | object | Arbitrary key-value pairs | no | Max 50 keys | |
| `on_behalf_of` | string | Account the charge was made on behalf of (expandable) | yes | Prefix `acct_` | Connect only |
| `outcome` | object | Details about payment authorization/decline | yes | See `charges.outcome` | |
| `paid` | boolean | Whether charge succeeded or was authorized | no | | `true` if `status=succeeded` |
| `payment_intent` | string | ID of the associated PaymentIntent (expandable) | yes | Prefix `pi_` | Present for charges created via PaymentIntent (2019+) |
| `payment_method` | string | ID of the payment method used | yes | Prefix `pm_` | |
| `payment_method_details` | object | Details about the payment method at transaction time | yes | See `charges.payment_method_details` | |
| `receipt_email` | string | Email for sending receipt | yes | | |
| `receipt_number` | string | Receipt number for accounting | yes | | |
| `receipt_url` | string | URL to the hosted receipt page | yes | HTTPS URL | |
| `refunded` | boolean | Whether fully refunded | no | | `true` only when `amount_refunded == amount` |
| `refunds` | object | List of refunds applied to this charge (expandable) | no | List object; `data[]` = Refund objects | |
| `review` | string | ID of the Review object if charge is under review (expandable) | yes | Prefix `prv_` | Radar only |
| `shipping` | object | Shipping information | yes | Same structure as `customers.address` + `name` + `phone` | |
| `source` | object | The payment source that was charged (legacy; expandable) | yes | Card or BankAccount object | For pre-PaymentIntent charges; `null` for modern PI-based charges |
| `source_transfer` | string | ID of transfer from source | yes | Prefix `tr_` | Connect only |
| `statement_descriptor` | string | Statement descriptor prefix (up to 22 characters) | yes | | |
| `statement_descriptor_suffix` | string | Suffix appended to statement descriptor | yes | Up to 22 characters | |
| `status` | string | Outcome of the charge | no | `"succeeded"`, `"pending"`, `"failed"` | |
| `transfer_data` | object | Transfer to destination account (Connect) | yes | See sub-table | |
| `transfer_group` | string | Transfer group identifier for grouping related transfers | yes | | |

### charges.billing_details (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `address` | object | Billing address | yes | Same structure as `customers.address` |
| `email` | string | Billing email | yes | |
| `name` | string | Billing name | yes | |
| `phone` | string | Billing phone | yes | |
| `tax_id` | string | Taxpayer ID (used in LATAM markets) | yes | |

### charges.fraud_details (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `stripe_report` | string | Stripe's Radar fraud assessment | yes | `"fraudulent"` if flagged |
| `user_report` | string | Merchant-reported fraud status | yes | `"safe"` or `"fraudulent"` |

### charges.outcome (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `advice_code` | string | Advice for failed charges | yes | `"confirm_card_data"`, `"do_not_try_again"`, `"try_again_later"` |
| `network_advice_code` | string | 2-digit network advice code | yes | |
| `network_decline_code` | string | Alphanumeric network decline code | yes | |
| `network_status` | string | Network authorization result | yes | `"approved_by_network"`, `"declined_by_network"`, `"not_sent_to_network"`, `"reversed_after_approval"` |
| `reason` | string | Detailed decline/block reason | yes | `"highest_risk_level"`, `"elevated_risk_level"`, `"rule"`, etc. |
| `risk_level` | string | Radar risk assessment level | yes | `"normal"`, `"elevated"`, `"highest"`, `"not_assessed"`, `"unknown"` |
| `risk_score` | integer | Radar risk score | yes | 0–100; only for evaluated payments |
| `rule` | string | Radar rule that triggered (expandable) | yes | |
| `seller_message` | string | Human-readable outcome description for the merchant | yes | |
| `type` | string | Outcome type | no | `"authorized"`, `"manual_review"`, `"issuer_declined"`, `"blocked"`, `"invalid"` |

### charges.payment_method_details (object)

The structure is polymorphic: the `type` field indicates which nested object is populated. Only the object matching `type` contains data; all others are absent or null.

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `type` | string | Payment method type | no | `"card"`, `"card_present"`, `"ach_credit_transfer"`, `"ach_debit"`, `"acss_debit"`, `"affirm"`, `"afterpay_clearpay"`, `"alipay"`, `"amazon_pay"`, `"alma"`, `"au_becs_debit"`, `"bacs_debit"`, `"bancontact"`, `"billie"`, `"bizum"`, `"blik"`, `"boleto"`, `"cashapp"`, `"crypto"`, `"customer_balance"`, `"eps"`, `"fpx"`, `"giropay"`, `"grabpay"`, `"ideal"`, `"interac_present"`, `"kakao_pay"`, `"klarna"`, `"konbini"`, `"kr_card"`, `"link"`, `"mb_way"`, `"mobilepay"`, `"multibanco"`, `"naver_pay"`, `"nz_bank_account"`, `"oxxo"`, `"p24"`, `"pay_by_bank"`, `"payco"`, `"paynow"`, `"paypal"`, `"paypay"`, `"payto"`, `"pix"`, `"promptpay"`, `"revolut_pay"`, `"samsung_pay"`, `"satispay"`, `"scalapay"`, `"sepa_debit"`, `"sofort"`, `"stripe_account"`, `"sunbit"`, `"swish"`, `"twint"`, `"upi"`, `"us_bank_account"`, `"wechat"`, `"wechat_pay"` |

#### charges.payment_method_details.card (object — most common)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `amount_authorized` | integer | Authorized amount | yes | |
| `authorization_code` | string | Auth code from issuer | yes | |
| `brand` | string | Card brand | yes | `"amex"`, `"cartes_bancaires"`, `"diners"`, `"discover"`, `"eftpos_au"`, `"jcb"`, `"link"`, `"mastercard"`, `"unionpay"`, `"visa"`, `"unknown"` |
| `capture_before` | integer | Auto-refund timestamp if not captured | yes | Unix epoch |
| `checks` | object | CVC and address verification results | yes | See `checks` sub-table |
| `country` | string | 2-letter ISO country of card issuer | yes | |
| `exp_month` | integer | 2-digit expiration month | no | 1–12 |
| `exp_year` | integer | 4-digit expiration year | no | |
| `extended_authorization` | object | Extended capture window status | yes | `status`: `"disabled"` or `"enabled"` |
| `fingerprint` | string | Unique identifier for the card number (for de-duplication) | yes | |
| `funding` | string | Funding type | yes | `"credit"`, `"debit"`, `"prepaid"`, `"unknown"` |
| `incremental_authorization` | object | Incremental auth support | yes | `status`: `"available"` or `"unavailable"` |
| `installments` | object | Installment plan details | yes | `plan.count` (integer), `plan.interval` (`"month"`), `plan.type` (`"fixed_count"`, `"bonus"`, `"revolving"`) |
| `last4` | string | Last four card digits | yes | |
| `mandate` | string | Mandate ID used | yes | |
| `multicapture` | object | Multiple capture support | yes | `status`: `"available"` or `"unavailable"` |
| `network` | string | Card network | yes | `"amex"`, `"cartes_bancaires"`, `"diners"`, `"discover"`, `"eftpos_au"`, `"interac"`, `"jcb"`, `"link"`, `"mastercard"`, `"unionpay"`, `"visa"`, `"unknown"` |
| `network_token` | object | Network token credentials | yes | |
| `network_transaction_id` | string | Financial network transaction ID | yes | |
| `overcapture` | object | Over-capture support | yes | `maximum_amount_capturable` (integer), `status` |
| `regulated_status` | string | Whether card is regulated | yes | `"regulated"`, `"unregulated"` |
| `three_d_secure` | object | 3DS authentication details | yes | See `three_d_secure` sub-table |
| `transaction_link_id` | string | Mastercard Transaction Link ID | yes | Max 22 chars |
| `wallet` | object | Digital wallet details | yes | See `wallet` sub-table |

##### charges.payment_method_details.card.checks (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `address_line1_check` | string | Address line 1 verification | yes | `"pass"`, `"fail"`, `"unavailable"`, `"unchecked"` |
| `address_postal_code_check` | string | Postal code verification | yes | `"pass"`, `"fail"`, `"unavailable"`, `"unchecked"` |
| `cvc_check` | string | CVC verification | yes | `"pass"`, `"fail"`, `"unavailable"`, `"unchecked"` |

##### charges.payment_method_details.card.three_d_secure (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `authentication_flow` | string | 3DS flow type | yes | `"challenge"`, `"frictionless"` |
| `electronic_commerce_indicator` | string | ECI value | yes | `"01"`, `"02"`, `"05"`, `"06"`, `"07"` |
| `exemption_indicator` | string | Exemption type requested | yes | `"low_risk"`, `"none"` |
| `exemption_indicator_applied` | boolean | Whether exemption was applied | yes | |
| `result` | string | 3DS outcome | yes | `"attempt_acknowledged"`, `"authenticated"`, `"exempted"`, `"failed"`, `"not_supported"`, `"processing_error"` |
| `result_reason` | string | Reason for 3DS outcome | yes | `"abandoned"`, `"bypassed"`, `"canceled"`, `"card_not_enrolled"`, `"network_not_supported"`, `"protocol_error"`, `"rejected"` |
| `transaction_id` | string | 3DS XID or Directory Server Transaction ID | yes | |
| `version` | string | 3DS version | yes | e.g., `"1.0.2"`, `"2.1.0"`, `"2.2.0"` |

##### charges.payment_method_details.card.wallet (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `type` | string | Wallet type | no | `"amex_express_checkout"`, `"apple_pay"`, `"google_pay"`, `"link"`, `"masterpass"`, `"samsung_pay"`, `"visa_checkout"` |
| `dynamic_last4` | string | Tokenized device account last 4 digits | yes | Only for tokenized wallets |
| `apple_pay` | object | Apple Pay details | yes | `type`: `"apple_pay"` or `"apple_pay_later"` |
| `google_pay` | object | Google Pay details | yes | Empty object |
| `link` | object | Link wallet details | yes | Empty object |
| `masterpass` | object | Masterpass details | yes | Contains `billing_address`, `email`, `name`, `shipping_address` |
| `visa_checkout` | object | Visa Checkout details | yes | Contains `billing_address`, `email`, `name`, `shipping_address` |

#### charges.payment_method_details — select other payment method types

The following types have their own nested object under `payment_method_details.<type>`. Key fields only:

| Type | Key fields |
|---|---|
| `ach_credit_transfer` | `account_number`, `bank_name`, `routing_number`, `swift_code` |
| `ach_debit` | `account_holder_type` (enum: `individual`/`company`), `bank_name`, `country`, `fingerprint`, `last4`, `routing_number` |
| `acss_debit` | `bank_name`, `fingerprint`, `institution_number`, `last4`, `mandate`, `transit_number`, `expected_debit_date` (YYYY-MM-DD) |
| `affirm` | `transaction_id`, `location`, `reader` |
| `afterpay_clearpay` | `order_id`, `reference` |
| `alipay` | `buyer_id`, `fingerprint`, `transaction_id` |
| `alma` | `transaction_id`, `installments.count` |
| `amazon_pay` | `transaction_id`, `funding.type`, `funding.card` (passthrough card details) |
| `au_becs_debit` | `bsb_number`, `fingerprint`, `last4`, `mandate`, `expected_debit_date` |
| `bacs_debit` | `fingerprint`, `last4`, `mandate`, `sort_code`, `expected_debit_date` |
| `bancontact` | `bank_code`, `bank_name`, `bic`, `generated_sepa_debit`, `iban_last4`, `preferred_language` (enum: `en`/`de`/`fr`/`nl`), `verified_name` |
| `boleto` | `tax_id` (CPF/CNPJ) |
| `cashapp` | `buyer_id`, `cashtag`, `transaction_id` |
| `crypto` | `buyer_address`, `fingerprint`, `network` (enum: `base`/`ethereum`/`polygon`/`solana`/`tempo`), `token_currency` (enum: `usdc`/`usdg`/etc.), `transaction_hash` |
| `eps` | `bank` (28-value enum, see docs), `verified_name` |
| `fpx` | `bank` (22-value enum), `transaction_id` |
| `giropay` | `bank_code`, `bank_name`, `bic`, `verified_name` |
| `ideal` | `bank` (20-value enum), `bic` (21-value enum), `generated_sepa_debit`, `iban_last4`, `transaction_id`, `verified_name` |
| `klarna` | `payment_method_category` (enum: `pay_later`/`pay_now`/`pay_with_financing`/`pay_in_installments`), `preferred_locale`, `payer_details.address.country` |
| `konbini` | `store.chain` (enum: `familymart`/`lawson`/`ministop`/`seicomart`) |
| `kr_card` | `brand` (22-value Korean card brand enum), `buyer_id`, `last4`, `transaction_id` |
| `link` | `country` |
| `mobilepay` | `card.brand`, `card.country`, `card.exp_month`, `card.exp_year`, `card.last4` |
| `multibanco` | `entity`, `reference` |
| `nz_bank_account` | `account_holder_name`, `bank_code`, `bank_name`, `branch_code`, `last4`, `suffix`, `expected_debit_date` |
| `oxxo` | `number` |
| `p24` | `bank` (26-value Polish bank enum), `reference`, `verified_name` |
| `paypal` | `country`, `payer_email`, `payer_id`, `payer_name`, `seller_protection.status` (enum: `eligible`/`not_eligible`/`partially_eligible`), `transaction_id` |
| `payto` | `bsb_number`, `last4`, `mandate`, `pay_id` |
| `pix` | `bank_transaction_id`, `mandate` |
| `revolut_pay` | `transaction_id`, `funding.type`, `funding.card` (passthrough) |
| `sepa_debit` | `bank_code`, `branch_code`, `country`, `fingerprint`, `last4`, `mandate`, `expected_debit_date` |
| `sofort` | `bank_code`, `bank_name`, `bic`, `country`, `generated_sepa_debit`, `iban_last4`, `preferred_language` (enum: `de`/`en`/`es`/`fr`/`it`/`nl`/`pl`), `verified_name` |
| `swish` | `fingerprint`, `payment_reference`, `verified_phone_last4` |
| `us_bank_account` | `account_holder_type` (enum: `individual`/`company`), `account_type` (enum: `checking`/`savings`), `bank_name`, `fingerprint`, `last4`, `mandate`, `payment_reference`, `routing_number`, `expected_debit_date` |
| `wechat_pay` | `fingerprint`, `location`, `reader` |
| `card_present` | (In-person / Terminal) `brand`, `cardholder_name`, `country`, `emv_auth_data`, `exp_month`, `exp_year`, `fingerprint`, `funding`, `generated_card`, `incremental_authorization_supported`, `issuer`, `last4`, `location`, `network`, `offline.stored_at`, `offline.type`, `overcapture_supported`, `read_method` (enum), `reader`, `receipt.*` (EMV fields), `wallet.type` |

**Edge cases & exceptions (charges):**
- Amounts are always in the **smallest currency unit** (cents for USD; but some currencies like JPY have no decimal and use whole units).
- `amount_captured` can be less than `amount` for partial captures (e.g., hotel pre-auth).
- `paid=true` includes both `succeeded` and authorized-but-not-settled charges; check `status` for the canonical state.
- `balance_transaction` is null for failed/uncaptured charges — no funds moved.
- `payment_method_details` is absent/null for some legacy charge types created without a payment method.
- `source` (the legacy field) is mutually exclusive with `payment_method`; modern charges use `payment_method`.
- `invoice` links back to the Invoice that triggered this charge (for subscription billing). Null for ad-hoc charges.
- Disputes change the `disputed` flag and emit `charge.dispute.*` events, but the Charge object itself is not deleted.
- `refunds` is a list object embedded in the Charge — it requires expansion or a separate `/v1/refunds?charge=ch_…` call if `has_more=true`.
- `failure_code` and `failure_message` are null on successful charges and can be null on charges that failed before reaching the card network.
- Our stored subset is partial: stored fields include `id`, `object`, `amount`, `amount_captured`, `amount_refunded`, `captured`, `created`, `currency`, `customer`, `description`, `failure_code`, `failure_message`, `metadata`, `paid`, `payment_intent`, `refunded`, `status`. Fields absent in stored payloads include `billing_details`, `outcome`, `payment_method_details`, `receipt_url`, `statement_descriptor`, `livemode`, `balance_transaction`, and many more.

**Source:** https://docs.stripe.com/api/charges/object

---

## invoices — `GET https://api.stripe.com/v1/invoices`

An Invoice is a statement of amounts owed by a customer. Invoices are generated automatically for subscriptions each billing period, or manually for one-off billing. An invoice progresses through a lifecycle: `draft` → `open` → (`paid` | `void` | `uncollectible`). Invoices contain line items, tax calculations, discount applications, and a link to the charge or payment intent that settled them.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `in_`; draft previews prefix `upcoming_in` | |
| `object` | string | Object type discriminator | no | Always `"invoice"` | |
| `account_country` | string | Country of the Stripe account | yes | ISO 3166-1 alpha-2 | |
| `account_name` | string | Public name of the Stripe account | yes | | |
| `account_tax_ids` | array | Tax IDs of the Stripe account | yes | Array of TaxId objects (expandable) | |
| `amount_due` | integer | Final amount due at invoice finalization | no | Smallest currency unit | May differ from `total` due to starting balance |
| `amount_overpaid` | integer | Amount overpaid | no | Smallest currency unit | |
| `amount_paid` | integer | Amount already paid | no | Smallest currency unit | |
| `amount_paid_off_stripe` | integer | Amount paid outside Stripe | no | Smallest currency unit | |
| `amount_remaining` | integer | Difference between `amount_due` and `amount_paid` | no | Smallest currency unit | |
| `amount_shipping` | integer | Total shipping amount on the invoice | no | Smallest currency unit | 0 if no shipping |
| `application` | string | Connect Application ID (expandable) | yes | Prefix `ca_` | |
| `attempt_count` | integer | Number of payment attempts | no | Non-negative integer | |
| `attempted` | boolean | Whether a payment attempt has been made | no | | |
| `auto_advance` | boolean | Whether Stripe will automatically finalize and collect this invoice | no | | `false` for manually managed invoices |
| `automatic_tax` | object | Automatic tax settings | no | See `invoices.automatic_tax` sub-table | |
| `automatically_finalizes_at` | integer | When the invoice will auto-finalize | yes | Unix epoch seconds | Null for already-finalized or manual invoices |
| `billing_reason` | string | Why the invoice was created | yes | `"manual"`, `"quote_accept"`, `"subscription"`, `"subscription_create"`, `"subscription_cycle"`, `"subscription_threshold"`, `"subscription_update"`, `"upcoming"`, `"automatic_pending_invoice_item_invoice"` | |
| `collection_method` | string | How the invoice will be collected | no | `"charge_automatically"`, `"send_invoice"` | |
| `confirmation_secret` | object | Client secret for confirming payment | yes | See sub-table | Only on certain invoice types |
| `created` | integer | Unix timestamp of invoice creation | no | Unix epoch seconds | Incremental cursor |
| `currency` | string | Three-letter ISO currency code | no | e.g., `"usd"` | |
| `custom_fields` | array | Custom fields displayed on invoice | yes | Array of `{name, value}` objects | |
| `customer` | string | Customer being billed (expandable) | no | Prefix `cus_` | |
| `customer_account` | string | Account representing the customer | yes | | |
| `customer_address` | object | Customer address snapshot at finalization | yes | Same as `customers.address` | Frozen after finalization; does not change if customer updates address |
| `customer_email` | string | Customer email snapshot | yes | | Frozen after finalization |
| `customer_name` | string | Customer name snapshot | yes | | Frozen after finalization |
| `customer_phone` | string | Customer phone snapshot | yes | | Frozen after finalization |
| `customer_shipping` | object | Customer shipping info snapshot | yes | `name`, `phone`, address object | Frozen after finalization |
| `customer_tax_exempt` | string | Customer tax exempt status snapshot | yes | `"exempt"`, `"none"`, `"reverse"` | Frozen after finalization |
| `customer_tax_ids` | array | Customer tax IDs snapshot | yes | Array of `{type, value}` | Frozen after finalization; 150+ type enum values |
| `default_payment_method` | string | Default payment method for this invoice (expandable) | yes | Prefix `pm_` | Overrides customer default |
| `default_source` | string | Default payment source (expandable) | yes | | Legacy |
| `default_tax_rates` | array | Tax rates applied at invoice level | no | Array of TaxRate objects | See `invoices.tax_rate` sub-table |
| `description` | string | Invoice memo | yes | Max 1,500 characters | |
| `discounts` | array | Discount IDs applied to the invoice (expandable) | no | Array of strings | |
| `due_date` | integer | Date payment is due | yes | Unix epoch seconds | Null for `charge_automatically` invoices |
| `effective_at` | integer | Date the invoice takes effect (overrides system date on PDF) | yes | Unix epoch seconds | |
| `ending_balance` | integer | Customer balance after invoice finalization | yes | Smallest currency unit | Null until finalized |
| `footer` | string | Footer text on the invoice | yes | | |
| `from_invoice` | object | Details of invoice that was cloned | yes | `{action, invoice}` | Present only for cloned invoices |
| `hosted_invoice_url` | string | URL to hosted invoice page | yes | HTTPS URL | Null until finalized |
| `invoice_pdf` | string | URL to download invoice PDF | yes | HTTPS URL | Null until finalized |
| `issuer` | object | Connected account issuing the invoice | no | `{type: "account"/"self", account?}` | |
| `last_finalization_error` | object | Error from last finalization attempt | yes | See `invoices.last_finalization_error` | |
| `latest_revision` | string | ID of most recent non-draft revision | yes | Prefix `in_` | |
| `lines` | object | Line items on the invoice | no | List object; see `invoices.lines` | |
| `livemode` | boolean | Live vs. test mode | no | | |
| `metadata` | object | Arbitrary key-value pairs | yes | | |
| `next_payment_attempt` | integer | Timestamp of next payment attempt | yes | Unix epoch seconds | Null for `send_invoice` method |
| `number` | string | Unique invoice number shown on emails | yes | e.g., `"MYCOMP-0001"` | Null until finalized |
| `on_behalf_of` | string | Account funds are attributed to (expandable) | yes | | Connect only |
| `parent` | object | Parent that generated this invoice | yes | See `invoices.parent` | |
| `payment_settings` | object | Payment configuration passed to PaymentIntent | no | See `invoices.payment_settings` | |
| `payments` | object | Payments for this invoice (expandable) | no | List object; see `invoices.payments` | |
| `period_end` | integer | Latest timestamp for invoice items | no | Unix epoch seconds | |
| `period_start` | integer | Earliest timestamp for invoice items | no | Unix epoch seconds | |
| `post_payment_credit_notes_amount` | integer | Total post-payment credit notes issued | no | Smallest currency unit | |
| `pre_payment_credit_notes_amount` | integer | Total pre-payment credit notes issued | no | Smallest currency unit | |
| `receipt_number` | string | Receipt number on email receipts | yes | | |
| `rendering` | object | Rendering settings for PDF | yes | See sub-table | |
| `shipping_cost` | object | Shipping cost details | yes | See `invoices.shipping_cost` | |
| `shipping_details` | object | Shipping address for the invoice | yes | `name`, `phone`, `address` | |
| `starting_balance` | integer | Customer balance before finalization | no | Smallest currency unit; negative = credit | |
| `statement_descriptor` | string | Extra info on credit card statement | yes | | |
| `status` | string | Invoice status | yes | `"draft"`, `"open"`, `"paid"`, `"uncollectible"`, `"void"` | Null only for upcoming preview invoices |
| `status_transitions` | object | Timestamps when status changed | no | See `invoices.status_transitions` | |
| `subtotal` | integer | Total before invoice-level discounts or exclusive taxes | no | Smallest currency unit | |
| `subtotal_excluding_tax` | integer | Subtotal before taxes | yes | Smallest currency unit | |
| `test_clock` | string | Test clock ID | yes | | Test mode only |
| `threshold_reason` | object | What triggered a threshold invoice | yes | See sub-table | |
| `total` | integer | Total after discounts and taxes | no | Smallest currency unit | |
| `total_discount_amounts` | array | Discount breakdown | yes | Array of `{amount, discount}` | |
| `total_excluding_tax` | integer | Total after discounts, before taxes | yes | Smallest currency unit | |
| `total_pretax_credit_amounts` | array | Pretax credit amounts | yes | Array of `{type, amount, discount?, credit_balance_transaction?}` | |
| `total_taxes` | array | Aggregate tax info across all line items | yes | See `invoices.total_taxes` | |
| `webhooks_delivered_at` | integer | When invoice webhooks were delivered | yes | Unix epoch seconds | |

### invoices.automatic_tax (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `enabled` | boolean | Whether automatic tax calculation is on | no | |
| `status` | string | Status of tax calculation | yes | `"complete"`, `"failed"`, `"requires_location_inputs"` |
| `liability.type` | string | Type of account bearing tax liability | yes | `"account"`, `"self"` |
| `liability.account` | string | Connected account ID (if type=account) | yes | |
| `provider` | string | Tax provider used | yes | |
| `disabled_reason` | string | Why automatic tax was disabled | yes | `"finalization_requires_location_inputs"`, `"finalization_system_error"` |

### invoices.lines (list object)

The `lines` object is a paginated list. `has_more=true` means additional line items must be fetched via `/v1/invoices/{id}/lines`.

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `object` | string | Always `"list"` | no | |
| `data` | array | Array of line item objects | no | |
| `has_more` | boolean | Whether more line items exist | no | |
| `total_count` | integer | Total number of line items | no | |
| `url` | string | URL to fetch paginated items | no | |

Each `lines.data[]` item (line item):

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `id` | string | Line item ID | no | Prefix `il_` |
| `object` | string | Always `"line_item"` | no | |
| `amount` | integer | Line item amount in smallest currency unit | no | |
| `currency` | string | ISO currency code | no | |
| `description` | string | Description | yes | |
| `discount_amounts` | array | Discounts applied to this line | yes | Array of `{amount, discount}` |
| `discountable` | boolean | Whether discounts can apply | no | Always `false` for prorations |
| `discounts` | array | Discount IDs (expandable) | no | |
| `invoice` | string | Parent invoice ID | yes | |
| `livemode` | boolean | Live vs. test | no | |
| `metadata` | object | Key-value pairs | no | Reflects subscription metadata unless overridden |
| `parent` | object | What generated this line item | yes | `type`: `"invoice_item_details"` or `"subscription_item_details"` |
| `period` | object | Period covered | no | `{start: timestamp, end: timestamp}` |
| `pretax_credit_amounts` | array | Pretax credit amounts | yes | |
| `pricing` | object | Pricing info | yes | `type`, `unit_amount_decimal`, `price_details.{price, product}` |
| `quantity` | integer | Quantity (truncated integer) | yes | |
| `quantity_decimal` | string | Quantity with up to 12 decimal places | yes | |
| `subtotal` | integer | Subtotal before discounts/taxes | no | |
| `taxes` | array | Tax info | yes | Array of `{type, amount, tax_behavior, taxability_reason, taxable_amount, tax_rate_details?}` |

### invoices.status_transitions (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `finalized_at` | integer | When draft was finalized | yes | Unix epoch seconds |
| `marked_uncollectible_at` | integer | When marked uncollectible | yes | Unix epoch seconds |
| `paid_at` | integer | When paid | yes | Unix epoch seconds |
| `voided_at` | integer | When voided | yes | Unix epoch seconds |

### invoices.last_finalization_error (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `type` | string | Error type | no | `"api_error"`, `"card_error"`, `"idempotency_error"`, `"invalid_request_error"` |
| `code` | string | Error code | yes | |
| `message` | string | Human-readable message | yes | |
| `param` | string | Parameter related to error | yes | |
| `doc_url` | string | URL for error details | yes | |
| `payment_method_type` | string | Payment method type that failed | yes | |
| `advice_code` | string | Card issuer advice | yes | |
| `network_advice_code` | string | Network advice code | yes | |
| `network_decline_code` | string | Network decline code | yes | |

### invoices.shipping_cost (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `amount_subtotal` | integer | Shipping before taxes | no | |
| `amount_tax` | integer | Tax on shipping | no | 0 if no tax |
| `amount_total` | integer | Shipping after taxes | no | |
| `shipping_rate` | string | ShippingRate ID applied (expandable) | yes | |
| `taxes` | array | Tax breakdown (expandable) | yes | Array of `{amount, rate, taxable_amount, taxability_reason}` |

### invoices.payment_settings (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `default_mandate` | string | Mandate ID to use | yes | |
| `payment_method_options` | object | Per-method configuration | yes | Nested objects for: `acss_debit`, `bancontact`, `card`, `customer_balance`, `konbini`, `payto`, `pix`, `sepa_debit`, `upi`, `us_bank_account` |
| `payment_method_types` | array | Allowed payment method types | yes | 40+ type enum values |

### invoices.payments (list object)

Each `payments.data[]` item:

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `id` | string | Invoice payment ID | no | |
| `object` | string | Always `"invoice_payment"` | no | |
| `amount_paid` | integer | Amount paid | yes | Null until `paid` status |
| `amount_requested` | integer | Amount intended to be paid | no | |
| `created` | integer | Creation timestamp | no | Unix epoch seconds |
| `currency` | string | ISO currency code | no | |
| `invoice` | string | Parent invoice ID | no | |
| `is_default` | boolean | Whether this is the Stripe-auto-created default payment | no | |
| `livemode` | boolean | Live vs. test | no | |
| `payment.type` | string | Payment object type | no | `"charge"`, `"payment_intent"`, `"payment_record"` |
| `payment.charge` | string | Charge ID (expandable) | yes | Only if type=charge (pre-PaymentIntent era) |
| `payment.payment_intent` | string | PaymentIntent ID (expandable) | yes | Present for invoices from March 15, 2019+ |
| `payment.payment_record` | string | PaymentRecord ID (expandable) | yes | |
| `status` | string | Payment status | no | `"open"`, `"paid"`, `"canceled"` |
| `status_transitions.paid_at` | integer | When paid | yes | Unix epoch |
| `status_transitions.canceled_at` | integer | When canceled | yes | Unix epoch |

**Edge cases & exceptions (invoices):**
- `customer_*` snapshot fields (`customer_address`, `customer_email`, `customer_name`, `customer_phone`, `customer_shipping`, `customer_tax_exempt`, `customer_tax_ids`) are **frozen at finalization time** and do not update if the customer changes their info afterward.
- `status=null` only happens for upcoming preview invoices (returned by `/v1/invoices/upcoming`); real persisted invoices always have a status.
- `lines` is a paginated list object — invoices with many items have `lines.has_more=true` and require additional API calls to `/v1/invoices/{id}/lines`.
- `hosted_invoice_url` and `invoice_pdf` are null for `draft` invoices; they appear after finalization.
- `total` can differ from `amount_due` because `amount_due` accounts for the customer's starting credit balance.
- The `billing_reason=upcoming` is a special preview type — it is not a real persisted invoice.
- `discount` on the invoice is distinct from `discounts` on line items; both can coexist.
- **Our stored subset:** stored fields include only `id`, `object`, `number`, `amount_paid`, `total`, `metadata`, `created`, `amount_due`, `currency`, `customer`, `status`. Many fields are absent including `lines`, `payment_settings`, `status_transitions`, `billing_reason`, `automatic_tax`, etc.

**Source:** https://docs.stripe.com/api/invoices/object

---

## subscriptions — `GET https://api.stripe.com/v1/subscriptions`

A Subscription represents a customer's recurring billing relationship. It manages billing intervals, trial periods, cancellation logic, and links to the invoices it generates. Subscriptions are the central object for SaaS billing: each period-end automatically creates and pays an invoice. A subscription's `status` drives the entire billing state machine.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `sub_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"subscription"` | |
| `application` | string | Connect Application ID (expandable) | yes | Prefix `ca_` | |
| `application_fee_percent` | float | Percentage of subscription transferred to app owner | yes | 0–100, max 2 decimal places | Connect only |
| `automatic_tax` | object | Automatic tax settings | no | See `subscriptions.automatic_tax` | |
| `billing_cycle_anchor` | integer | UTC reference timestamp aligning future billing cycles | no | Unix epoch seconds | |
| `billing_cycle_anchor_config` | object | Fixed values for computing `billing_cycle_anchor` | yes | `{day_of_month, hour?, minute?, month?, second?}` | |
| `billing_mode` | object | Controls proration and invoice calculation method | no | `{type: "classic"/"flexible", updated_at?, flexible?}` | |
| `billing_schedules` | array | Billing schedules applied to specific items | no | Array of schedule objects | |
| `billing_thresholds` | object | Thresholds that trigger invoice creation mid-period | yes | `{amount_gte?, reset_billing_cycle_anchor?}` | |
| `cancel_at` | integer | Timestamp for scheduled automatic cancellation | yes | Unix epoch seconds | |
| `cancel_at_period_end` | boolean | Whether to cancel at end of current period | no | | |
| `canceled_at` | integer | When the subscription was canceled | yes | Unix epoch seconds | |
| `cancellation_details` | object | Details about cancellation | yes | See `subscriptions.cancellation_details` | |
| `collection_method` | string | How payment is collected | no | `"charge_automatically"`, `"send_invoice"` | |
| `created` | integer | Unix timestamp of creation | no | Unix epoch seconds | Incremental cursor |
| `currency` | string | Three-letter ISO currency code | no | e.g., `"usd"` | |
| `current_period_end` | integer | End of current billing period | no | Unix epoch seconds | Next invoice generated at this time |
| `current_period_start` | integer | Start of current billing period | no | Unix epoch seconds | |
| `customer` | string | Customer ID (expandable) | no | Prefix `cus_` | |
| `customer_account` | string | Account representing the customer | yes | | |
| `days_until_due` | integer | Days until invoice is due | yes | | Only for `send_invoice`; null for `charge_automatically` |
| `default_payment_method` | string | Default payment method (expandable) | yes | Prefix `pm_` | |
| `default_source` | string | Default payment source (expandable) | yes | | Legacy |
| `default_tax_rates` | array | Default tax rates | yes | Array of TaxRate objects (see `invoices.tax_rate`) | |
| `description` | string | Subscription description | yes | Max 500 characters | |
| `discounts` | array | Applied discounts (expandable) | yes | Array of discount IDs | |
| `ended_at` | integer | When the subscription ended | yes | Unix epoch seconds | Only set after cancellation |
| `invoice_settings` | object | Invoice billing settings | no | `{account_tax_ids?, issuer.{type, account?}}` | |
| `items` | object | Subscription items with prices | no | List object; see `subscriptions.items` | |
| `latest_invoice` | string | Most recent invoice ID (expandable) | yes | Prefix `in_` | |
| `livemode` | boolean | Live vs. test mode | no | | |
| `managed_payments` | object | Managed Payments configuration | yes | `{enabled: boolean}` | |
| `metadata` | object | Arbitrary key-value pairs | no | | |
| `next_pending_invoice_item_invoice` | integer | When pending items will next be billed | yes | Unix epoch seconds | |
| `on_behalf_of` | string | Account the charges are on behalf of (expandable) | yes | | Connect only |
| `pause_collection` | object | Payment pause settings | yes | See `subscriptions.pause_collection` | |
| `payment_settings` | object | Payment settings for invoices | yes | Same structure as `invoices.payment_settings` | |
| `pending_invoice_item_interval` | object | Interval for billing pending items | yes | `{interval: "day"/"week"/"month"/"year", interval_count: integer}` | |
| `pending_setup_intent` | string | SetupIntent ID for collecting auth (expandable) | yes | Prefix `seti_` | |
| `pending_update` | object | Pending updates awaiting payment | yes | See `subscriptions.pending_update` | |
| `presentment_details` | object | Currency presented to customer | yes | `{presentment_currency: string}` | |
| `schedule` | string | Subscription schedule ID (expandable) | yes | Prefix `sub_sched_` | |
| `start_date` | integer | When subscription was first created | no | Unix epoch seconds | |
| `status` | string | Current status | no | `"incomplete"`, `"incomplete_expired"`, `"trialing"`, `"active"`, `"past_due"`, `"canceled"`, `"unpaid"`, `"paused"` | |
| `test_clock` | string | Test clock ID (expandable) | yes | | Test mode only |
| `transfer_data` | object | Transfer settings for Connect | yes | `{amount_percent?, destination}` | |
| `trial_end` | integer | Trial period end | yes | Unix epoch seconds | |
| `trial_settings` | object | Trial end behavior | yes | `{end_behavior.missing_payment_method: "cancel"/"create_invoice"/"pause"}` | |
| `trial_start` | integer | Trial period start | yes | Unix epoch seconds | |

### subscriptions.cancellation_details (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `comment` | string | Additional cancellation comments | yes | |
| `feedback` | string | Cancellation feedback | yes | `"customer_service"`, `"low_quality"`, `"missing_features"`, `"other"`, `"switched_service"`, `"too_complex"`, `"too_expensive"`, `"unused"` |
| `reason` | string | Cancellation reason | yes | `"canceled_by_retention_policy"`, `"cancellation_requested"`, `"payment_disputed"`, `"payment_failed"` |

### subscriptions.pause_collection (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `behavior` | string | What happens to invoices while paused | no | `"keep_as_draft"`, `"mark_uncollectible"`, `"void"` |
| `resumes_at` | integer | When collection resumes | yes | Unix epoch seconds |

### subscriptions.pending_update (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `billing_cycle_anchor` | integer | New billing cycle anchor if applied | yes | Unix epoch seconds |
| `expires_at` | integer | Expiry of pending update | no | Unix epoch seconds |
| `subscription_items` | array | Subscription items if update applied | yes | |
| `trial_end` | integer | New trial end date | yes | Unix epoch seconds |
| `trial_from_plan` | boolean | Whether plan's trial period applies | yes | |

### subscriptions.items (list object)

Each `items.data[]` item (SubscriptionItem):

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `id` | string | SubscriptionItem ID | no | Prefix `si_` |
| `object` | string | Always `"subscription_item"` | no | |
| `billed_until` | integer | Period for which item has been billed (expandable) | yes | Unix epoch |
| `billing_thresholds` | object | Usage thresholds for this item | yes | `{usage_gte: integer}` |
| `created` | integer | Creation timestamp | no | Unix epoch seconds |
| `current_period_end` | integer | End of current period | no | Unix epoch |
| `current_period_start` | integer | Start of current period | no | Unix epoch |
| `discounts` | array | Discounts (expandable) | yes | |
| `metadata` | object | Key-value pairs | no | |
| `price` | object | The Price object for this item | no | See `prices` stream for full schema |
| `quantity` | integer | Quantity | yes | Null for metered prices |
| `subscription` | string | Parent subscription ID | no | |
| `tax_rates` | array | Tax rates for this item | yes | Array of TaxRate objects |

**Status transitions:**
- `incomplete` → customer did not complete initial payment within 23 hours
- `incomplete_expired` → terminal state; subscription cannot be reactivated
- `trialing` → in free trial; transitions to `active` or `past_due` at `trial_end`
- `active` → healthy paying subscription
- `past_due` → payment failed but retries are ongoing per retry schedule
- `canceled` → terminal; cannot be reactivated
- `unpaid` → all retries exhausted; subscription persists but access should be revoked
- `paused` → trial ended without payment method (when `trial_settings.end_behavior.missing_payment_method=pause`)

**Edge cases & exceptions (subscriptions):**
- Default `GET /v1/subscriptions` returns only **non-canceled** subscriptions. To get all statuses including canceled, pass `status=all`. This is a common data-completeness trap.
- There is **no `updated_at` field** on subscriptions. Mutations are only visible via Events (`customer.subscription.updated`, etc.) or a full refresh. This is why our pipeline uses `full_refresh` for subscriptions.
- `current_period_end` and `current_period_start` refer to the billing period, not the subscription lifetime; they advance with each billing cycle.
- `items` is a list object and may require pagination if a subscription has many items (`has_more=true`).
- `pending_update` exists when a subscription update has been requested but the required payment has not been confirmed. The update is discarded if `expires_at` passes without payment.
- `trial_settings.end_behavior` determines what happens when the trial ends without a payment method — it can `cancel`, `create_invoice` (with `send_invoice` collection), or `pause`.
- **Our stored subset:** stored fields include only `id`, `object`, `metadata`, `cancel_at_period_end`, `created`, `current_period_end`, `current_period_start`, `customer`, `status`. Fields absent include `items`, `latest_invoice`, `payment_settings`, `trial_end`, `trial_start`, `billing_cycle_anchor`, etc.

**Source:** https://docs.stripe.com/api/subscriptions/object

---

## events — `GET https://api.stripe.com/v1/events`

An Event is Stripe's audit log and webhook payload. Every time a Stripe object changes state, Stripe creates an Event describing what happened, including a snapshot of the changed object. Events are the only way to see mutations to objects that lack `updated_at` (customers, subscriptions, products, prices). Events are retained for **30 days** — queries beyond this window return no results. The `type` field determines the semantic meaning; the `data.object` contains the full state of the changed object at the time of the event.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique event identifier | no | Prefix `evt_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"event"` | |
| `account` | string | Connected account that originated the event | yes | Prefix `acct_` | Connect only; null for platform events |
| `api_version` | string | Stripe API version used to render `data` | yes | Date string, e.g., `"2024-06-20"` | Null for events before Oct 31, 2014 |
| `context` | string | Auth context for fetching this event | yes | | |
| `created` | integer | When the event was created | no | Unix epoch seconds | Incremental cursor |
| `data` | object | Data associated with the event | no | See `events.data` | |
| `livemode` | boolean | Live vs. test mode | no | | |
| `pending_webhooks` | integer | Number of webhooks not yet successfully delivered | no | Non-negative integer | 0 once all delivered |
| `request` | object | API request that triggered the event | yes | See `events.request` | Null for Stripe-automatic events |
| `type` | string | Event type descriptor | no | See event types list below | |

### events.data (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `object` | object | The API resource relevant to the event | no | Full object snapshot (e.g., full Invoice for `invoice.created`); shape varies by event `type` |
| `previous_attributes` | object | Names of updated attributes and their prior values | yes | Only present in `*.updated` events; if an array was updated, contains the entire prior array |

### events.request (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `id` | string | API request ID that caused this event | yes | Null for Stripe-automatic events (subscription renewals, etc.) |
| `idempotency_key` | string | Idempotency key from the triggering request | yes | Null for events before May 23, 2017 |

### Event type taxonomy

Events follow the pattern `<object>.<verb>`. Key event types by object:

| Category | Event types |
|---|---|
| **account** | `account.updated`, `account.application.authorized`, `account.application.deauthorized`, `account.external_account.created/deleted/updated` |
| **billing** | `billing.alert.triggered`, `billing.credit_balance_transaction.created`, `billing.credit_grant.created/updated`, `billing.meter.created/deactivated/reactivated/updated` |
| **charges** | `charge.captured`, `charge.expired`, `charge.failed`, `charge.pending`, `charge.refunded`, `charge.succeeded`, `charge.updated`, `charge.refund.updated` |
| **charge disputes** | `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated` |
| **checkout** | `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_failed/succeeded` |
| **customers** | `customer.created`, `customer.deleted`, `customer.updated`, `customer.discount.created/deleted/updated`, `customer.source.created/deleted/expiring/updated`, `customer.subscription.created/deleted/paused/resumed/trial_will_end/updated`, `customer.subscription.pending_update_applied/expired`, `customer.tax_id.created/deleted/updated` |
| **invoices** | `invoice.created`, `invoice.deleted`, `invoice.finalization_failed`, `invoice.finalized`, `invoice.marked_uncollectible`, `invoice.overdue`, `invoice.overpaid`, `invoice.paid`, `invoice.payment_action_required`, `invoice.payment_attempt_required`, `invoice.payment_failed`, `invoice.payment_succeeded`, `invoice.sent`, `invoice.upcoming`, `invoice.updated`, `invoice.voided`, `invoice.will_be_due`, `invoice_payment.paid` |
| **invoice items** | `invoiceitem.created`, `invoiceitem.deleted` |
| **payment intents** | `payment_intent.amount_capturable_updated`, `payment_intent.canceled`, `payment_intent.created`, `payment_intent.partially_funded`, `payment_intent.payment_failed`, `payment_intent.processing`, `payment_intent.requires_action`, `payment_intent.succeeded` |
| **payment methods** | `payment_method.attached/detached/updated/automatically_updated` |
| **payouts** | `payout.canceled`, `payout.created`, `payout.failed`, `payout.paid`, `payout.reconciliation_completed`, `payout.updated` |
| **prices** | `price.created`, `price.deleted`, `price.updated` |
| **products** | `product.created`, `product.deleted`, `product.updated` |
| **refunds** | `refund.created`, `refund.failed`, `refund.updated` |
| **subscriptions (schedule)** | `subscription_schedule.aborted/canceled/completed/created/expiring/released/updated` |
| **transfers** | `transfer.created`, `transfer.reversed`, `transfer.updated` |
| **issuing** | `issuing_authorization.*`, `issuing_card.*`, `issuing_cardholder.*`, `issuing_dispute.*`, `issuing_token.*`, `issuing_transaction.*` |
| **tax** | `tax.settings.updated`, `tax_rate.created/updated` |
| **other** | `balance.available`, `file.created`, `mandate.updated`, `plan.created/deleted/updated`, `promotion_code.created/updated`, `quote.*`, `radar.early_fraud_warning.*`, `review.opened/closed`, `setup_intent.*`, `topup.*`, `financial_connections.*`, `identity.*`, `terminal.*` |

**Edge cases & exceptions (events):**
- Events are retained for **30 days only**. Queries with `created[lt]` beyond 30 days return empty results — full-history event analysis requires a real-time webhook ingestion approach.
- `data.object` contains a snapshot of the object as it was **when the event was generated** using the API version pinned to the webhook endpoint or the `api_version` field. If the API version differs from the current version, field names may differ.
- `data.previous_attributes` is only present in `*.updated` events and contains a **sparse** diff (only changed fields, not the full previous object).
- `request.id` is null for Stripe-automatic events (subscription billing cycles, trial endings, etc.) since no API request triggered them.
- Events do not deduplicate: if Stripe retries a webhook, the same event arrives multiple times. Idempotency is the receiver's responsibility.
- `pending_webhooks` counts webhooks that have not been successfully delivered (200 response) yet; it reaches 0 once all endpoints have acknowledged.
- Our stored payloads contain a **heavily trimmed** `data.object`: the event payload we store includes only a partial object snapshot (e.g., `{amount, metadata, id}` from a PaymentIntent) rather than the full Stripe event `data.object`. Full event objects can be much larger.
- The `invoice.upcoming` event type is special: it fires 3-7 days before the next invoice and `data.object` is an upcoming invoice preview, not a persisted invoice.
- Events for objects created on behalf of connected accounts have an `account` field identifying which connected account is affected.

**Source:** https://docs.stripe.com/api/events/object  |  https://docs.stripe.com/api/events/types

---

## balance_transactions — `GET https://api.stripe.com/v1/balance_transactions`

A BalanceTransaction represents an entry in the Stripe balance ledger. Every fund movement (charge, refund, payout, fee, dispute, transfer, etc.) creates a corresponding balance transaction that records the gross amount, fees deducted, net impact, and availability date. This is the primary accounting record for reconciling Stripe payouts to bank deposits.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `txn_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"balance_transaction"` | |
| `amount` | integer | Gross amount in smallest currency unit | no | Positive = charged to another party; negative = funds sent | |
| `available_on` | integer | When net funds become available in the Stripe balance | no | Unix epoch seconds | Differs from `created` due to settlement delays |
| `balance_type` | string | Which balance this transaction affects | no | `"issuing"`, `"payments"`, `"refund_and_dispute_prefunding"`, `"risk_reserved"` | |
| `created` | integer | When the transaction was created | no | Unix epoch seconds | Incremental cursor |
| `currency` | string | Three-letter ISO currency code | no | Lowercase, e.g., `"usd"` | |
| `description` | string | Arbitrary description | yes | | |
| `exchange_rate` | float | Exchange rate if currency conversion occurred | yes | `amount × exchange_rate = amount in another currency` | Null for single-currency transactions |
| `fee` | integer | Total fees in smallest currency unit | no | Always positive | |
| `fee_details` | array | Breakdown of fees | no | See `balance_transactions.fee_details` | |
| `net` | integer | Net impact to Stripe balance (`amount - fee`) | no | Positive = balance increment; negative = balance decrement | |
| `reporting_category` | string | Category for accounting/reporting | no | See reporting categories in Stripe docs | e.g., `"charge"`, `"refund"`, `"payout"`, `"stripe_fee"` |
| `source` | string | ID of the related Stripe object (expandable) | yes | e.g., Charge ID, Payout ID, Refund ID | Null for some adjustment types |
| `status` | string | Availability status | no | `"available"`, `"pending"` | |
| `type` | string | Transaction type | no | See type enum below | |

### balance_transactions.fee_details (array of objects)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `amount` | integer | Fee amount in smallest currency unit | no | |
| `application` | string | Connect application that earned this fee | yes | |
| `currency` | string | ISO currency code | no | |
| `description` | string | Description of the fee | yes | |
| `type` | string | Fee category | no | `"application_fee"`, `"payment_method_passthrough_fee"`, `"stripe_fee"`, `"tax"`, `"withheld_tax"` |

### balance_transactions.type enum (exhaustive)

`adjustment`, `advance`, `advance_funding`, `anticipation_repayment`, `application_fee`, `application_fee_refund`, `charge`, `climate_order_purchase`, `climate_order_refund`, `connect_collection_transfer`, `contribution`, `fee_credit_funding`, `inbound_transfer`, `inbound_transfer_reversal`, `issuing_authorization_hold`, `issuing_authorization_release`, `issuing_dispute`, `issuing_transaction`, `obligation_outbound`, `obligation_reversal_inbound`, `payment`, `payment_failure_refund`, `payment_network_reserve_hold`, `payment_network_reserve_release`, `payment_refund`, `payment_reversal`, `payment_unreconciled`, `payout`, `payout_cancel`, `payout_failure`, `payout_minimum_balance_hold`, `payout_minimum_balance_release`, `refund`, `refund_failure`, `reserve_hold`, `reserve_release`, `reserve_transaction`, `reserved_funds`, `stripe_balance_payment_debit`, `stripe_balance_payment_debit_reversal`, `stripe_fee`, `stripe_fx_fee`, `tax_fee`, `topup`, `topup_reversal`, `transfer`, `transfer_cancel`, `transfer_failure`, `transfer_refund`

**Edge cases & exceptions (balance_transactions):**
- `available_on` can be days after `created` depending on the country and settlement schedule (e.g., US bank payouts settle T+2; instant payouts are immediate).
- `amount` is positive for funds going into Stripe and negative for funds leaving (e.g., payouts and refunds have negative `amount`).
- `net = amount - fee` — this is what actually hits the Stripe balance.
- `exchange_rate` is set when the presentment currency differs from the settlement currency.
- `source` is expandable and can resolve to many object types (Charge, Refund, Dispute, Payout, Transfer, etc.) depending on `type`.
- `balance_type` differentiates between regular payment balance (`"payments"`), Issuing card balance (`"issuing"`), and risk-reserved funds.
- Some `type` values (like `adjustment`) have no corresponding source object.
- **Not currently stored in atmos_kg.** This stream exists in the DLT plan but has no rows in our `integration_raw` table as of 2026-06-06.
- The list endpoint supports `created` range filters but NOT an `updated_at` filter. It is effectively append-only (new transactions are created, existing ones are not mutated).

**Source:** https://docs.stripe.com/api/balance_transactions/object

---

## products — `GET https://api.stripe.com/v1/products`

A Product describes what you are selling — it is the catalog entry for a good or service. Products are linked to Prices (which define the amount and billing cadence). Products are used in invoices, subscriptions, checkout sessions, and on customer-facing receipts.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `prod_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"product"` | |
| `active` | boolean | Whether the product can be used for new purchases | no | | Archived products have `active=false` |
| `created` | integer | Unix timestamp of creation | no | Unix epoch seconds | |
| `default_price` | string | ID of the default Price (expandable) | yes | Prefix `price_` | |
| `description` | string | Displayable product description | yes | | Shown to customers |
| `images` | array of strings | List of image URLs | no | Up to 8 URLs; each max 2 MB | Empty array if none |
| `livemode` | boolean | Live vs. test mode | no | | |
| `marketing_features` | array of objects | Marketing feature bullets | no | Up to 15 items; each `{name?: string}` (max 80 chars) | Empty array if none |
| `metadata` | object | Arbitrary key-value pairs | no | | |
| `name` | string | Product name shown to customers | no | | |
| `package_dimensions` | object | Shipping dimensions | yes | See `products.package_dimensions` | Only for physical goods |
| `shippable` | boolean | Whether the product is a physical good requiring shipping | yes | | |
| `statement_descriptor` | string | Appears on credit card statement for subscription charges | yes | Max 22 characters | Subscriptions only |
| `tax_code` | string | Tax code ID (expandable) | yes | Prefix `txcd_` | Used by Stripe Tax |
| `tax_details` | object | Tax details | yes | `{tax_code?, performance_location?}` | |
| `unit_label` | string | Unit label shown on receipts, invoices, Checkout | yes | e.g., `"seat"`, `"GB"` | |
| `updated` | integer | Unix timestamp of last update | no | Unix epoch seconds | |
| `url` | string | URL for a publicly accessible product webpage | yes | HTTPS URL | |

### products.package_dimensions (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `height` | float | Height in inches | no | |
| `length` | float | Length in inches | no | |
| `weight` | float | Weight in ounces | no | |
| `width` | float | Width in inches | no | |

**Edge cases & exceptions (products):**
- `active=false` products are "archived" — they still exist and historical invoices/subscriptions reference them, but they cannot be used for new purchases. The list endpoint by default returns only `active=true` products; pass `active=false` or omit the filter to get all.
- `images` max 8 URLs; Stripe does not host the images — these are references to externally hosted files.
- `statement_descriptor` only appears on statements for subscription payments (not one-time charges via Checkout which use the charge-level descriptor).
- `default_price` can be null if no default is set; this must be expanded to get the full Price object.
- **Not currently stored in atmos_kg.** This stream exists in the DLT plan but has no rows in our `integration_raw` table as of 2026-06-06.
- Products have `updated` (unlike customers and subscriptions), so incremental sync by `updated` is theoretically possible — but the DLT plan treats products as `full_refresh` because there is no server-side `updated_after` filter on the list endpoint.
- The `Events` stream captures `product.created`, `product.deleted`, and `product.updated` for incremental change detection.

**Source:** https://docs.stripe.com/api/products/object

---

## prices — `GET https://api.stripe.com/v1/prices`

A Price defines the unit cost, billing frequency, and currency of a Product. A single Product can have multiple Prices (e.g., monthly and annual; USD and EUR). Prices are attached to Subscription Items to determine what a customer is charged. Prices are immutable once created (unit_amount, currency, and billing_scheme cannot change); instead, new Prices are created and subscriptions migrated.

| Field | Type | Description | Nullable / Optional | Enum / Format / Units | Notes |
|---|---|---|---|---|---|
| `id` | string | Unique identifier | no | Prefix `price_` | Primary key |
| `object` | string | Object type discriminator | no | Always `"price"` | |
| `active` | boolean | Whether this price can be used for new purchases | no | | |
| `billing_scheme` | string | How the price per period is computed | no | `"per_unit"`, `"tiered"` | |
| `created` | integer | Unix timestamp of creation | no | Unix epoch seconds | |
| `currency` | string | Three-letter ISO currency code | no | Lowercase, e.g., `"usd"` | |
| `currency_options` | object | Multi-currency price definitions | yes | Hash of ISO currency code → per-currency price config | See `prices.currency_options` |
| `custom_unit_amount` | object | Config for customer-adjustable amounts ("pay what you want") | yes | See `prices.custom_unit_amount` | |
| `livemode` | boolean | Live vs. test mode | no | | |
| `lookup_key` | string | Dynamic lookup key for programmatic price retrieval | yes | Max 200 characters | Used with `/v1/prices?lookup_keys[]=…` |
| `metadata` | object | Arbitrary key-value pairs | no | | |
| `nickname` | string | Brief internal description (not shown to customers) | yes | | |
| `product` | string | Associated product ID (expandable) | no | Prefix `prod_` | |
| `recurring` | object | Recurring billing components | yes | See `prices.recurring`; null for one-time prices | |
| `tax_behavior` | string | How tax is applied | yes | `"exclusive"`, `"inclusive"`, `"unspecified"` | |
| `tiers` | array | Pricing tiers (when `billing_scheme=tiered`) | yes | See `prices.tiers` | |
| `tiers_mode` | string | Tiering strategy | yes | `"graduated"`, `"volume"` | Only present when `billing_scheme=tiered` |
| `transform_quantity` | object | Transform usage before billing calculation | yes | See `prices.transform_quantity`; cannot combine with `tiers` | |
| `type` | string | Purchase frequency | no | `"one_time"`, `"recurring"` | |
| `unit_amount` | integer | Unit price in smallest currency unit | yes | Null for tiered and custom_unit_amount prices | Only when `billing_scheme=per_unit` |
| `unit_amount_decimal` | string | Unit price as decimal string (up to 12 places) | yes | e.g., `"1000.50"` | High-precision alternative to `unit_amount` |

### prices.recurring (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `interval` | string | Billing frequency unit | no | `"day"`, `"week"`, `"month"`, `"year"` |
| `interval_count` | integer | Number of intervals between charges | no | e.g., 3 with `interval=month` → quarterly |
| `meter` | string | Meter ID for metered billing | yes | Prefix `mtr_` |
| `usage_type` | string | How quantity is determined | no | `"metered"`, `"licensed"` |

### prices.tiers (array of objects)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `flat_amount` | integer | Price for the entire tier (flat fee) | yes | Smallest currency unit |
| `flat_amount_decimal` | string | Flat amount as decimal string | yes | Up to 12 decimal places |
| `unit_amount` | integer | Per-unit price for this tier | yes | Smallest currency unit |
| `unit_amount_decimal` | string | Per-unit amount as decimal string | yes | Up to 12 decimal places |
| `up_to` | integer | Maximum quantity (inclusive) for this tier | yes | Null for the last tier (no upper limit) |

### prices.transform_quantity (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `divide_by` | integer | Divide usage by this number before calculating billing | no | |
| `round` | string | Rounding direction after division | no | `"up"`, `"down"` |

### prices.custom_unit_amount (object)

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `maximum` | integer | Maximum amount the customer can specify | yes | Smallest currency unit |
| `minimum` | integer | Minimum amount | yes | Smallest currency unit |
| `preset` | integer | Default starting amount | yes | Customer can update it |

### prices.currency_options (object)

Keys are ISO 4217 currency codes (e.g., `"eur"`, `"gbp"`). Each value has:

| Field | Type | Description | Nullable | Enum / Format |
|---|---|---|---|---|
| `custom_unit_amount` | object | Per-currency custom amount config | yes | Same structure as `prices.custom_unit_amount` |
| `tax_behavior` | string | Tax treatment for this currency | yes | `"exclusive"`, `"inclusive"`, `"unspecified"` |
| `tiers` | array | Per-currency pricing tiers | yes | Same structure as `prices.tiers` |
| `unit_amount` | integer | Per-currency unit amount | yes | |
| `unit_amount_decimal` | string | Per-currency unit amount as decimal | yes | |

**Edge cases & exceptions (prices):**
- Prices are **immutable** in their core fields (`unit_amount`, `currency`, `billing_scheme`, `recurring`). To change pricing, create a new Price and migrate subscriptions. Only `active`, `nickname`, `lookup_key`, and `metadata` are mutable.
- `unit_amount` is null for `tiered` billing_scheme and for `custom_unit_amount` prices. Always check `billing_scheme` before assuming `unit_amount` is set.
- `tiers` is only present when `billing_scheme=tiered`; the last tier has `up_to=null` (no ceiling).
- `tiers_mode="graduated"` charges each tier's rate for the quantity within that tier; `tiers_mode="volume"` charges the rate of the tier the total quantity falls into for all units.
- `transform_quantity` is mutually exclusive with `tiers`.
- `recurring` is null for `type="one_time"` prices.
- `lookup_key` allows the same logical price to be referenced by name (e.g., `"monthly_pro"`); swapping `lookup_key` to a new price updates the reference without changing consumer code.
- The `currency_options` hash can have many entries (one per supported currency) and must be fetched with `?expand[]=currency_options` to see the full set.
- **Not currently stored in atmos_kg.** This stream exists in the DLT plan but has no rows in our `integration_raw` table as of 2026-06-06.
- The DLT plan treats prices as `full_refresh` (no server-side `updated_after` filter); the `Events` stream captures `price.created`, `price.deleted`, `price.updated` for change detection.

**Source:** https://docs.stripe.com/api/prices/object

---

## Cross-object relationships & identifiers

| Relationship | How they link | Stability |
|---|---|---|
| Customer → Charge | `charges.customer = customers.id` | `customer` ID stable; `charges.id` stable |
| Customer → Invoice | `invoices.customer = customers.id` | Stable |
| Customer → Subscription | `subscriptions.customer = customers.id` | Stable |
| Subscription → Invoice | `invoices.parent.subscription_details.subscription = subscriptions.id` | Stable |
| Invoice → Charge | `invoices.payments[].payment.charge = charges.id` OR `invoices.payments[].payment.payment_intent` | Stable |
| Charge → BalanceTransaction | `charges.balance_transaction = balance_transactions.id` | Stable; null for failed charges |
| Subscription → SubscriptionItem → Price | `subscriptions.items.data[].price.id` | Price IDs stable; items may be replaced during subscription updates |
| Price → Product | `prices.product = products.id` | Stable |
| Event → any object | `events.data.object.id` matches the ID of the changed object; `events.type` identifies object type | Stable |
| Charge → PaymentIntent | `charges.payment_intent = pi_…` | Stable; `null` for pre-2019 charges |
| Invoice → LineItem | `invoices.lines.data[].id` (prefix `il_`) | Stable |
| Subscription → LatestInvoice | `subscriptions.latest_invoice = in_…` | Mutable (updates each cycle) |
| Customer → DefaultSource | `customers.default_source` | Mutable; can be updated |
| Customer → DefaultPaymentMethod | `customers.invoice_settings.default_payment_method` | Mutable |

**ID prefix quick reference:**

| Prefix | Object |
|---|---|
| `cus_` | Customer |
| `ch_` or `py_` | Charge |
| `in_` | Invoice |
| `sub_` | Subscription |
| `si_` | SubscriptionItem |
| `il_` | Invoice Line Item |
| `evt_` | Event |
| `txn_` | BalanceTransaction |
| `prod_` | Product |
| `price_` | Price |
| `pm_` | PaymentMethod |
| `pi_` | PaymentIntent |
| `seti_` | SetupIntent |
| `re_` | Refund |
| `dp_` | Dispute |
| `po_` | Payout |
| `tr_` | Transfer |
| `fee_` | ApplicationFee |
| `acct_` | Account (Connect) |
| `di_` | Discount |
| `ca_` | Connect Application |

---

## Integration-wide exceptions, gotchas & dynamic fields

**API versioning:** Stripe pins each API call to a version (`Stripe-Version` header or webhook endpoint setting). The current default is `2022-11-15` per the DLT plan, but real stored events show `api_version: "2024-06-20"`. Fields added in newer versions (e.g., `amount_overpaid` on Invoice, `billing_mode` on Subscription) will be absent in responses from older pinned versions. Always document which API version is pinned.

**Amount fields are always integers in smallest currency units:** USD uses cents (100 = $1.00), JPY uses whole yen (no decimals), HUF and other zero-decimal currencies also use whole units. A complete list of zero-decimal currencies is in the Stripe docs.

**No `updated_at` on most objects:** Customers, Subscriptions, Products, and Prices lack an `updated_at` field — the API has no server-side filter for "updated since". Detecting mutations for these objects requires either (a) full refresh or (b) consuming the Events stream (`customer.updated`, `customer.subscription.updated`, `product.updated`, `price.updated`). This is why our pipeline treats customers/subscriptions/products/prices as `full_refresh`.

**30-day Events retention:** The Events stream is bounded to 30 days. Any event older than 30 days cannot be retrieved. This makes it impossible to reconstruct full change history via events alone; backfilling requires direct object list endpoints.

**Subscription status filter trap:** `GET /v1/subscriptions` returns only non-canceled subscriptions by default. Pass `status=all` to include `canceled`, `incomplete`, and `incomplete_expired` subscriptions. Missing this results in silent data loss.

**Expandable fields:** Many ID fields (marked "(expandable)" throughout this document) can be expanded to their full objects by passing `expand[]` parameters. Without expansion, these fields return only the ID string. Our stored payloads contain only the IDs (not expanded objects) for references.

**Metadata:** All major objects support a `metadata` hash. Keys max 40 chars, values max 500 chars, max 50 pairs. Metadata is fully user-defined — the schema varies per merchant. Our stored payloads include the full metadata hash. Example custom metadata in stored payloads: `checkout_version`, `promo_code`, `segment`.

**Connect platform fields:** Several fields only appear on Connect (marketplace/platform) accounts: `application`, `application_fee`, `on_behalf_of`, `transfer_data`, `account` (on Events). These are absent on standard direct integrations.

**Livemode / Testmode separation:** `livemode=false` records are test data (created in Stripe's test environment). Production and test objects share the same API but are strictly separated by `livemode`. Our stored payloads all show `livemode: false` (test/sandbox data).

**Idempotency:** Stripe charges and payment intents support idempotency keys — duplicate requests return the same response. This affects ingestion dedup logic: two calls with the same idempotency key produce one Charge (not two).

**Decimal precision:** Where high-precision amounts are needed (e.g., metered billing, fractional cents), Stripe uses `*_decimal` string fields (e.g., `unit_amount_decimal`, `quantity_decimal`) alongside integer `*_amount` fields. The decimal string supports up to 12 decimal places.

**Legacy objects:** `Plan` objects (prefix `plan_`) are a legacy alias for recurring `Price` objects. They appear in old subscriptions and events. The current API uses Prices exclusively but Plan fields may appear in webhook payloads from older subscriptions.

**Currency options drift:** The `currency_options` field on Prices can expand to a large hash when multi-currency pricing is configured. The `prices` list endpoint requires `?expand[]=currency_options` to include it; by default the field is absent even though it is part of the Price object.

---

## Sources

| Object | Official Documentation URL |
|---|---|
| Customer | https://docs.stripe.com/api/customers/object |
| Charge | https://docs.stripe.com/api/charges/object |
| Invoice | https://docs.stripe.com/api/invoices/object |
| Subscription | https://docs.stripe.com/api/subscriptions/object |
| Event | https://docs.stripe.com/api/events/object |
| Event types | https://docs.stripe.com/api/events/types |
| Balance Transaction | https://docs.stripe.com/api/balance_transactions/object |
| Product | https://docs.stripe.com/api/products/object |
| Price | https://docs.stripe.com/api/prices/object |
| Charges list endpoint | https://docs.stripe.com/api/charges/list |
| Subscriptions list endpoint | https://docs.stripe.com/api/subscriptions/list |
| Stripe API reference root | https://docs.stripe.com/api |
