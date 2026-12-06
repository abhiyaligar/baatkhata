# Connectors

Owner-only. Every route is under `/api/owner/connectors/` and needs the owner PIN session. Shop id goes in `shop_id`.

| What | Route |
| --- | --- |
| Export (xlsx or csv) | `GET export/{stock,sales,orders,udhaar,udhaar-ledger,vendors,vendor-ledger}?format&period&from&to` |
| Tally XML or day-book CSV | `GET tally?from&to&mode=daily\|order&format=xml\|csv` plus ledger name params |
| Product template | `GET template?format=xlsx\|csv` |
| Product import | `POST import/products/preview`, then `POST import/products/confirm` (multipart: `file`, `shop_id`, optional `mapping`, `confirm=yes`) |
| Udhaar import (Khatabook / OkCredit) | `POST import/udhaar/preview`, then `POST import/udhaar/confirm` (also `resolutions`) |
| Google Sheets push | `POST google-sheets/sync` `{shop_id, kind, period?}` |
| Status cards | `GET status` |
| Signed download link | `GET download?token=` (owner session and a 10 minute token) |

Limits: 5 MB and 5000 data rows per import. Periods: `today`, `7d`, `30d`, `last_month`, `custom` (max 366 days). Shop days use India time.

## Safety

- Every exported text cell that starts with `=`, `+`, `-`, `@`, tab or carriage return gets a leading `'`. Imports remove that `'` again.
- Previews write nothing. Confirm re-reads the same file and validates it again against the current data. The client never sends rows back.
- Product imports go through `bulkCreateProducts` (40 per call, one undo step per call) and `updateProduct`, so `action_log`, `stock_ledger` and `undoLastCatalogueChange` work as usual. Blank cells leave existing values alone. Unknown vendors are row errors.
- Udhaar imports go through `addCredit` and `recordPayment` (append-only, `action_log`). Rows are applied oldest date first. The original date is kept in the entry note because ledger entries are stamped with the import time. A file (plus mapping) can be imported once; a second confirm returns 409.

## Khatabook and OkCredit

Their export formats are not confirmed. The importer guesses common headers (name, phone or mobile, amount, you gave, you got, type, date, note) and always lets the owner map columns by hand with `mapping` (`{"name": "Party", "amount": "Amt"}`). Direction: "You gave" or a credit type means the customer owes more; "You got" or a payment type means they paid. With one signed Amount column, a negative amount is a payment.

Customers match by phone (last 10 digits), then exact name. A close name (similarity 0.8 or more) is `fuzzy` and several matches are `ambiguous`. Both are skipped until the owner picks a customer id, `new` or `skip` in `resolutions`. Unknown people are created as new customers.

## Tally assumptions

These are not verified against a live Tally install. Test with a sample company first.

- Envelope: `ENVELOPE / HEADER (TALLYREQUEST Import Data, TYPE Data, ID Vouchers) / BODY / IMPORTDATA / REQUESTDESC (REPORTNAME Vouchers, STATICVARIABLES SVCURRENTCOMPANY) / REQUESTDATA / TALLYMESSAGE / VOUCHER`.
- `SVCURRENTCOMPANY` is the shop name unless `company` is given. It must match the company open in Tally.
- Sales vouchers come from orders with status `paid` or `on_credit`. Paid orders are debited to the Cash or UPI ledger by `pay_method` (`counter` is Cash). On-credit orders are debited to the customer name as a party ledger.
- `mode=daily` (default) makes one voucher per day per tender (and per customer for credit). `mode=order` makes one per order.
- Purchase vouchers come from vendor bills in `vendor_ledger` (reversed bills are left out). The party is the vendor name; the bill number is the voucher number.
- Ledger name defaults: `Sales`, `Purchase`, `Cash`, `UPI`. Override with `sales_ledger`, `purchase_ledger`, `cash_ledger`, `upi_ledger` (up to 100 characters). Party ledgers (customers, vendors) and these ledgers must exist in Tally, or Tally will create or reject them depending on its settings.
- Sales debit the party (`ISDEEMEDPOSITIVE` Yes, negative amount) and credit the sales ledger. Purchases do the reverse. Amounts are exact two decimal strings made from paise. Dates are `YYYYMMDD`.
- GST: when the shop profile has a GSTIN, each voucher carries `GSTREGISTRATIONTYPE` Regular and `CMPGSTIN`. Without a GSTIN neither tag is written. No tax split is made because the catalogue stores no GST rates; amounts are totals as billed.
- All text is XML-escaped and illegal XML characters are dropped.

## Google Sheets

Set `GOOGLE_SERVICE_ACCOUNT_JSON` (service account key) and `GOOGLE_SHEETS_SPREADSHEET_ID` on the server, then share the sheet with the service account email as Editor. Sync replaces the tab named after the export (for example `Stock`) and writes values as plain text (`RAW`), never as formulas.

## Coming soon

Razorpay, PhonePe / Paytm / Google Pay for Business, ONDC and Google Business Profile are status cards only.

## Audit notes (file import and export)

- Error rows in an import preview use the real spreadsheet row number, even when blank rows are skipped.
- Excel numbers are read with float noise removed (19.990000000000002 reads as 19.99). UTF-16 CSV files saved by Excel are accepted.
- Export filenames are date stamped on India time. The orders export has a Channel column (web, telegram, whatsapp, owner, unknown).
- Known leftovers: semicolon-separated CSV is not detected, and text cells that start with = + - @ are exported with a leading apostrophe (re-import removes it).
