# H Listing Security Specification

## 1. Data Invariants
1. `app_config/main`, `categories/{categoryId}`, `ad_categories/{categoryId}`, and `cities/{cityId}` may only be created, modified, or deleted by a verified Admin (`haseebboss0222@gmail.com` with `email_verified == true` or an entry in `/admins/{uid}`).
2. Disabled categories/ad_categories (`enabled == false`) and disabled cities (`enabled == false`) cannot be listed by non-admin visitors (`allow list: if existing().enabled == true || isAdmin()`).
3. `listings/{listingId}` and `advertisements/{advertisementId}` store NO phone PII directly. Non-admin users can only `get` or `list` approved posts (`status == 'approved'`) or their own signed-in submissions.
4. Non-admin publishers creating a listing or advertisement MUST set `status: 'pending'`, `featured: false`, `sold: false`, `views: 0`, and `createdAt == request.time`. Only Admin can approve, feature, mark sold, edit fields, or delete listings/advertisements after publication.
5. `listing_contacts/{listingId}` and `advertisement_contacts/{advertisementId}` forbid collection listing (`allow list: if false`) so phone numbers cannot be scraped. Single-doc `get` is permitted only for Admin, the signed-in owner, or an approved item (`exists(...) && get(...).data.status == 'approved'`).
6. `notifications/{notificationId}` is strictly Admin-readable and Admin-deletable/updatable; public listing or advertisement submissions may create a single notification tied atomically (`existsAfter`) to their `listingId` with `read: false` and `createdAt == request.time`.

## 2. Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated `app_config` write**: Writing `isAppUnderMaintenance: true` to `/app_config/main` as guest or regular user.
2. **Unverified Admin email spoof**: Signing in with `email: 'haseebboss0222@gmail.com'` and `email_verified: false` to update `/ad_categories/business-promotion`.
3. **Ghost field / Shadow update on `listings` or `advertisements`**: Creating an advertisement with extra field `isVerified: true` or `adminApproved: true` (blocked by `hasOnly(...)`).
4. **Status shortcutting on `advertisements` create**: Guest or advertiser creating an advertisement with `status: 'approved'` or `featured: true`.
5. **Non-admin edit after publication**: Publisher attempting to `update` title, price, or status on their own published listing or advertisement (`update` restricted to Admin except strict +1 `views` increment).
6. **Non-admin delete after publication**: Publisher attempting to `delete` a pending or approved listing/advertisement (`allow delete: if isValidId(...) && isAdmin()`).
7. **Unauthorized pending item scraping**: Non-admin running a `list` query on `/advertisements` without `where('status', '==', 'approved')` (rejected by rule `resource.data.status == 'approved' || isAdmin()`).
8. **Contact scraping (`list`)**: Any user attempting `list` on `/listing_contacts` or `/advertisement_contacts` (blocked by `allow list: if false`).
9. **Pending contact read**: Non-admin attempting `get` on `/advertisement_contacts/{id}` where `/advertisements/{id}` is `pending`.
10. **Oversized ID poisoning**: Writing a document with a 300-character ID or illegal `/` characters (`isValidId` rejects).
11. **Array overflow / photo payload poisoning**: Creating an advertisement with 6 photos or a >180KB string in `photos[0]` (`photos.size() <= 5` and per-element size checks reject).
12. **Timestamp tampering / orphan notification**: Creating a notification pointing to a non-existent `listingId` without an atomic batch create in `listings` or `advertisements` (`existsAfter` rejects).
