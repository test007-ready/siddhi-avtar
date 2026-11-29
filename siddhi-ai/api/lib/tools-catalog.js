'use strict';
/* The gateway's documented operations, as data.
 *
 * Every row is [group, label, 'METHOD /path', kind, extraParams, tip?]. Path parameters are read out of
 * the `{name}` braces themselves and always required; `extraParams` adds query (GET/DELETE) or body
 * (POST/PUT/PATCH) fields. A name prefixed `~` is a number, `^` a boolean, `%` a raw JSON value.
 *
 * kind is the Tap Law boundary, and it is the only thing the runner trusts:
 *   read    — no side effect, answers directly
 *   write   — changes provider or account state, needs an owner tap
 *   send    — puts something in front of a person, needs an owner tap
 *   spend   — moves money or commits a paid resource, needs an owner tap
 *   destroy — removes something that cannot be undone, needs an owner tap
 *
 * Adding an operation here is the only way the app can reach the gateway: there is no free-form
 * "call any URL" path anywhere in this stack.
 */

const GROUPS = [
  { id: 'rt', lane: 'realtime', label: 'Realtime endpoints', blurb: 'The webhook subscriptions that push events here, their delivery log, test fires and redelivery.' },
  { id: 'wa-connect', lane: 'whatsapp', label: 'WhatsApp · Connect', blurb: 'Embedded Signup, credential connect and number selection.' },
  { id: 'wa-register', lane: 'whatsapp', label: 'WhatsApp · Registration', blurb: 'Cloud API registration and Meta re-verification for a brought-your-own number.' },
  { id: 'wa-profile', lane: 'whatsapp', label: 'WhatsApp · Business profile', blurb: 'About, avatar, display name, username and their review states.' },
  { id: 'wa-templates', lane: 'whatsapp', label: 'WhatsApp · Templates', blurb: 'Template families, variants, Meta review outcomes and the approved library.' },
  { id: 'wa-flows', lane: 'whatsapp', label: 'WhatsApp · Flows', blurb: 'Flow JSON, versions, publishing, encryption key and submitted responses.' },
  { id: 'wa-inbox', lane: 'shared', label: 'Inbox · Conversations', blurb: 'Threads, messages, reactions, read state, typing, handover — one shape for every channel.' },
  { id: 'wa-groups', lane: 'whatsapp', label: 'WhatsApp · Groups', blurb: 'Group creation, participants, invite links and join requests.' },
  { id: 'wa-broadcast', lane: 'shared', label: 'Broadcasts', blurb: 'Drafts, recipients, scheduling and cancellation.' },
  { id: 'wa-sequences', lane: 'shared', label: 'Sequences', blurb: 'Multi-step follow-up programs and their enrollments.' },
  { id: 'wa-automation', lane: 'whatsapp', label: 'WhatsApp · Ice breakers', blurb: 'Conversational automation: the opener chips and commands a fresh chat shows.' },
  { id: 'wa-commerce', lane: 'whatsapp', label: 'WhatsApp · Catalog & commerce', blurb: 'Linked catalogs and the number’s commerce settings.' },
  { id: 'wa-calls', lane: 'whatsapp', label: 'WhatsApp · Calls', blurb: 'Calling config, live calls, recordings, cost estimates and call permissions.' },
  { id: 'wa-safety', lane: 'whatsapp', label: 'WhatsApp · Safety & quality', blurb: 'Block list, number status and quality signals.' },
  { id: 'wa-conversions', lane: 'whatsapp', label: 'WhatsApp · Conversions', blurb: 'Click-to-WhatsApp dataset and conversion events.' },
  { id: 'wa-events', lane: 'whatsapp', label: 'WhatsApp · Account events', blurb: 'Meta-originated history: review outcomes, restrictions, alerts.' },
  { id: 'wa-sandbox', lane: 'whatsapp', label: 'WhatsApp · Sandbox', blurb: 'The shared test number sessions.' },
  { id: 'wa-media', lane: 'whatsapp', label: 'WhatsApp · Inbound media', blurb: 'The files a customer sent. Meta deletes them after a few days, so the app caches them on arrival.' },
  { id: 'wa-numbers', lane: 'whatsapp', label: 'WhatsApp · Numbers & KYC', blurb: 'Search, purchase, KYC and caller-ID verification. Purchases spend money.' },
  { id: 'wa-pricing', lane: 'whatsapp', label: 'WhatsApp · Pricing & usage', blurb: 'What Meta and the gateway billed, per conversation and per number.' },
  { id: 'ig-connect', lane: 'instagram', label: 'Instagram · Connect', blurb: 'Page selection, partner businesses, follow status and the per-account webhook re-subscribe.' },
  { id: 'ig-content', lane: 'instagram', label: 'Instagram · Content', blurb: 'Stories, live media, tags, collaborators, audio and publishing limits.' },
  { id: 'ig-comments', lane: 'instagram', label: 'Instagram · Comments', blurb: 'Read, reply, hide, like and take a comment into a private DM.' },
  { id: 'ig-mentions', lane: 'instagram', label: 'Instagram · Mentions', blurb: 'Accounts that mentioned you in posts, captions and comments.' },
  { id: 'ig-automations', lane: 'instagram', label: 'Instagram · Comment-to-DM', blurb: 'Keyword funnels and their run logs.' },
  { id: 'ig-inbox', lane: 'shared', label: 'Instagram · DM settings', blurb: 'Ice breakers and the DM-side account settings.' },
  { id: 'pub-posts', lane: 'instagram', label: 'Publishing · Posts', blurb: 'Create, schedule, update, review, retry, delete and sync posts.' },
  { id: 'pub-queue', lane: 'instagram', label: 'Publishing · Queue', blurb: 'Recurring posting slots and what the next free one is.' },
  { id: 'pub-media', lane: 'shared', label: 'Publishing · Media & validation', blurb: 'Presigned uploads, platform preparation and dry-run validators.' },
  { id: 'an-inbox', lane: 'shared', label: 'Usage · Inbox analytics', blurb: 'Volume, response time, staffing load, source mix and the day × hour heatmap.' },
  { id: 'an-social', lane: 'instagram', label: 'Usage · Social analytics', blurb: 'Reach, followers, content decay, posting frequency and tracking windows.' },
  { id: 'core-accounts', lane: 'shared', label: 'Workspace · Accounts & usage', blurb: 'Connected accounts, profiles and the gateway usage counters.' },
];

/* Shared parameter vocabulary. A row only names its parameters; the shape lives here once. */
const P = {
  accountId: { label: 'Account id', tip: 'Any connected account in this workspace. Read them from Workspace · Accounts & usage → List accounts.' },
  platform: { label: 'Platform', options: ['whatsapp', 'instagram', 'facebook', 'telegram', 'x', 'linkedin', 'tiktok', 'youtube', 'gmail', 'outlook'] },
  profileId: { label: 'Profile id' },
  externalId: { label: 'Customer id (externalId)' },
  limit: { type: 'number', label: 'Limit', tip: 'Rows to return.' },
  skip: { type: 'number', label: 'Skip' },
  offset: { type: 'number', label: 'Offset' },
  q: { label: 'Search' },
  status: { label: 'Status', options: ['APPROVED', 'REJECTED', 'PENDING', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'PENDING_DELETION'] },
  category: { label: 'Category', options: ['MARKETING', 'UTILITY', 'AUTHENTICATION'] },
  language: { label: 'Language', tip: 'Meta locale, e.g. en_US or hi_IN.' },
  name: { label: 'Name' },
  days: { type: 'number', label: 'Days back' },
  conversationId: { label: 'Conversation id' },
  messageId: { label: 'Message id' },
  templateName: { label: 'Template name' },
  templateId: { label: 'Template id (Meta)' },
  flowId: { label: 'Flow id' },
  groupId: { label: 'Group id' },
  broadcastId: { label: 'Broadcast id' },
  sequenceId: { label: 'Sequence id' },
  automationId: { label: 'Automation id' },
  postId: { label: 'Post id' },
  commentId: { label: 'Comment id' },
  mediaId: { label: 'Media id' },
  storyId: { label: 'Story id' },
  audioId: { label: 'Audio id' },
  userId: { label: 'User id' },
  contactId: { label: 'Contact id' },
  windowId: { label: 'Tracking window id' },
  webhookId: { label: 'Webhook id' },
  eventId: { label: 'Event id' },
  body: { type: 'json', label: 'Request body (JSON)', tip: 'Sent to the gateway exactly as written.' },
  args: { type: 'json', label: 'Arguments (JSON)' },
  start: { label: 'Start (ISO date)' },
  end: { label: 'End (ISO date)' },
};

const ROWS = [
  /* ── Realtime endpoints ─────────────────────────────────────────────────────────────────────── */
  ['rt', 'List webhook endpoints', 'GET /v1/webhooks/settings', 'read', ''],
  ['rt', 'Create webhook endpoint', 'POST /v1/webhooks/settings', 'write', 'name!,url!,%events,secret,profileIds,^isActive', 'Points the gateway at this workspace. Nothing here sends or publishes anything: it only asks to be told when something happens.'],
  ['rt', 'Update webhook endpoint', 'PUT /v1/webhooks/settings', 'write', 'webhookId!,url,%events,^isActive,name', ''],
  ['rt', 'Delete webhook endpoint', 'DELETE /v1/webhooks/settings', 'destroy', 'webhookId', 'Removing the endpoint stops realtime delivery; the app falls back to polling.'],
  ['rt', 'Delivery log', 'GET /v1/webhooks/logs', 'read', 'limit,skip,status,event,webhookId,eventId', 'Every attempt with its status code — the place to look when the live feed goes quiet.'],
  ['rt', 'Redeliver an event', 'POST /v1/webhooks/logs/redeliver', 'write', 'eventId,webhookId', 'Replays the original payload byte for byte.'],
  ['rt', 'Send a test event', 'POST /v1/webhooks/test', 'write', 'webhookId', 'Proves the endpoint answers 2xx within five seconds.'],

  /* ── WhatsApp connect ───────────────────────────────────────────────────────────────────────── */
  ['wa-connect', 'Get OAuth connect URL', 'GET /v1/connect/{platform}', 'read', 'profileId,externalId', ''],
  ['wa-connect', 'List numbers for selection', 'GET /v1/connect/whatsapp/select-phone-number', 'read', '', 'The WABA numbers still waiting to be picked after Embedded Signup.'],
  ['wa-connect', 'Complete number selection', 'POST /v1/connect/whatsapp/select-phone-number', 'write', 'body%', ''],
  ['wa-connect', 'Embedded Signup session', 'POST /v1/connect/whatsapp/embedded-signup', 'write', 'body%', 'The owner performs the Meta consent screen in their own browser.'],
  ['wa-connect', 'Connect by credentials', 'POST /v1/connect/whatsapp/credentials', 'write', 'body%', ''],
  ['wa-connect', 'Embedded Signup SDK config', 'GET /v1/connect/whatsapp/sdk-config', 'read', '', ''],

  /* ── WhatsApp registration ──────────────────────────────────────────────────────────────────── */
  ['wa-register', 'Register on the Cloud API', 'POST /v1/accounts/{accountId}/whatsapp/register', 'write', 'body%', 'Moves the number onto production Cloud API messaging.'],
  ['wa-register', 'Request re-verification code', 'POST /v1/accounts/{accountId}/whatsapp/request-code', 'send', 'body%', 'Meta texts a code to the number owner. The code itself is never entered here.'],
  ['wa-register', 'Verify re-verification code', 'POST /v1/accounts/{accountId}/whatsapp/verify-code', 'write', 'body%', ''],

  /* ── WhatsApp business profile ──────────────────────────────────────────────────────────────── */
  ['wa-profile', 'Read business profile', 'GET /v1/whatsapp/business-profile', 'read', 'accountId', ''],
  ['wa-profile', 'Update business profile', 'POST /v1/whatsapp/business-profile', 'write', 'accountId,body%', ''],
  ['wa-profile', 'Upload profile picture', 'POST /v1/whatsapp/business-profile/photo', 'write', 'accountId,body%', ''],
  ['wa-profile', 'Display name status', 'GET /v1/whatsapp/business-profile/display-name', 'read', 'accountId', 'Meta’s review state for the display name — the gate on unrestricted sending.'],
  ['wa-profile', 'Request display name change', 'POST /v1/whatsapp/business-profile/display-name', 'write', 'accountId,name!', 'Goes back to Meta for review; the outcome arrives on whatsapp.account.name_status_updated.'],
  ['wa-profile', 'Read business username', 'GET /v1/whatsapp/business-profile/username', 'read', 'accountId', ''],
  ['wa-profile', 'Username suggestions', 'GET /v1/whatsapp/business-profile/username/suggestions', 'read', 'accountId,q', ''],
  ['wa-profile', 'Set business username', 'POST /v1/whatsapp/business-profile/username', 'write', 'accountId,name!', ''],
  ['wa-profile', 'Delete business username', 'DELETE /v1/whatsapp/business-profile/username', 'write', 'accountId', ''],

  /* ── Templates ──────────────────────────────────────────────────────────────────────────────── */
  ['wa-templates', 'List templates', 'GET /v1/whatsapp/templates', 'read', 'accountId,limit,skip,status', ''],
  ['wa-templates', 'Create template', 'POST /v1/whatsapp/templates', 'write', 'accountId,name!,category!,language,body%', 'Submits the template to Meta for review.'],
  ['wa-templates', 'Get template', 'GET /v1/whatsapp/templates/{templateName}', 'read', 'accountId,language', ''],
  ['wa-templates', 'Get template by Meta id', 'GET /v1/whatsapp/templates/id/{templateId}', 'read', 'accountId', 'The id the status_updated webhook carries.'],
  ['wa-templates', 'Update template', 'PATCH /v1/whatsapp/templates/{templateName}', 'write', 'accountId,language,body%', 'An approved template may be edited once per 24 hours, ten per 30 days.'],
  ['wa-templates', 'Update template by Meta id', 'PATCH /v1/whatsapp/templates/id/{templateId}', 'write', 'accountId,body%', ''],
  ['wa-templates', 'Delete template', 'DELETE /v1/whatsapp/templates/{templateName}', 'destroy', 'accountId,language', ''],
  ['wa-templates', 'Delete template by Meta id', 'DELETE /v1/whatsapp/templates/id/{templateId}', 'destroy', 'accountId', ''],
  ['wa-templates', 'Look up approved library', 'GET /v1/whatsapp/template-library', 'read', 'name,category,language,limit', 'Meta’s cross-business approved templates — the fastest way to a usable one.'],

  /* ── Flows ──────────────────────────────────────────────────────────────────────────────────── */
  ['wa-flows', 'List flows', 'GET /v1/whatsapp/flows', 'read', 'accountId', ''],
  ['wa-flows', 'Create flow', 'POST /v1/whatsapp/flows', 'write', 'accountId,body%', ''],
  ['wa-flows', 'Get flow', 'GET /v1/whatsapp/flows/{flowId}', 'read', 'accountId', ''],
  ['wa-flows', 'Update flow', 'PATCH /v1/whatsapp/flows/{flowId}', 'write', 'accountId,body%', ''],
  ['wa-flows', 'Delete flow', 'DELETE /v1/whatsapp/flows/{flowId}', 'destroy', 'accountId', ''],
  ['wa-flows', 'Read flow JSON', 'GET /v1/whatsapp/flows/{flowId}/json', 'read', 'accountId,version', ''],
  ['wa-flows', 'Upload flow JSON', 'PUT /v1/whatsapp/flows/{flowId}/json', 'write', '>accountId,body%', ''],
  ['wa-flows', 'Flow preview URL', 'GET /v1/whatsapp/flows/{flowId}/preview', 'read', 'accountId', ''],
  ['wa-flows', 'Flow versions', 'GET /v1/whatsapp/flows/{flowId}/versions', 'read', 'accountId', ''],
  ['wa-flows', 'Publish flow', 'POST /v1/whatsapp/flows/{flowId}/publish', 'write', 'accountId', ''],
  ['wa-flows', 'Deprecate flow', 'POST /v1/whatsapp/flows/{flowId}/deprecate', 'write', 'accountId', ''],
  ['wa-flows', 'Flows encryption key state', 'GET /v1/whatsapp/flows/encryption-key', 'read', 'accountId', ''],
  ['wa-flows', 'Register encryption key', 'POST /v1/whatsapp/flows/encryption-key', 'write', 'accountId,body%', ''],
  ['wa-flows', 'Send flow message', 'POST /v1/whatsapp/flows/send', 'send', 'accountId,body%', 'Delivers an interactive flow to a customer.'],
  ['wa-flows', 'Flow responses', 'GET /v1/whatsapp/flow-responses', 'read', 'accountId,flowId,limit', 'What customers submitted in a flow, parsed from the reply messages.'],

  /* ── Shared inbox ───────────────────────────────────────────────────────────────────────────── */
  ['wa-inbox', 'List conversations', 'GET /v1/inbox/conversations', 'read', 'platform,limit,skip,status,accountId', ''],
  ['wa-inbox', 'Search conversations', 'GET /v1/inbox/conversations/search', 'read', 'q,platform,limit', ''],
  ['wa-inbox', 'Get conversation', 'GET /v1/inbox/conversations/{conversationId}', 'read', '', ''],
  ['wa-inbox', 'Create conversation', 'POST /v1/inbox/conversations', 'write', 'platform,accountId,body%', ''],
  ['wa-inbox', 'Delete conversation', 'DELETE /v1/inbox/conversations/{conversationId}', 'destroy', '', ''],
  ['wa-inbox', 'Update conversation', 'PUT /v1/inbox/conversations/{conversationId}', 'write', 'status,body%', ''],
  ['wa-inbox', 'List messages', 'GET /v1/inbox/conversations/{conversationId}/messages', 'read', 'limit,skip', ''],
  ['wa-inbox', 'Send message', 'POST /v1/inbox/conversations/{conversationId}/messages', 'send', 'body%', 'Goes to a real person.'],
  ['wa-inbox', 'Mark as read', 'POST /v1/inbox/conversations/{conversationId}/read', 'write', '', ''],
  ['wa-inbox', 'Typing indicator', 'POST /v1/inbox/conversations/{conversationId}/typing', 'write', '^on', ''],
  ['wa-inbox', 'Hand over the thread', 'POST /v1/inbox/conversations/{conversationId}/thread-control', 'write', 'body%', 'Move control between the agent, a human and the business app.'],
  ['wa-inbox', 'Accept message request', 'POST /v1/inbox/conversations/{conversationId}/accept', 'write', '', ''],
  ['wa-inbox', 'Add reaction', 'POST /v1/inbox/conversations/{conversationId}/messages/{messageId}/reactions', 'send', 'emoji!,body%', ''],
  ['wa-inbox', 'Remove reaction', 'DELETE /v1/inbox/conversations/{conversationId}/messages/{messageId}/reactions', 'write', '', ''],
  ['wa-inbox', 'Resolve attachment', 'GET /v1/inbox/conversations/{conversationId}/messages/{messageId}/attachments/{index}', 'read', '', ''],

  /* ── Groups ─────────────────────────────────────────────────────────────────────────────────── */
  ['wa-groups', 'List groups', 'GET /v1/whatsapp/wa-groups', 'read', 'accountId,limit', ''],
  ['wa-groups', 'Get group', 'GET /v1/whatsapp/wa-groups/{groupId}', 'read', 'accountId', ''],
  ['wa-groups', 'Create group', 'POST /v1/whatsapp/wa-groups', 'write', 'accountId,name!,body%', ''],
  ['wa-groups', 'Update group settings', 'POST /v1/whatsapp/wa-groups/{groupId}', 'write', 'accountId,body%', ''],
  ['wa-groups', 'Delete group', 'DELETE /v1/whatsapp/wa-groups/{groupId}', 'destroy', 'accountId', ''],
  ['wa-groups', 'Add participants', 'POST /v1/whatsapp/wa-groups/{groupId}/participants', 'send', 'accountId,body%', 'People are added to a group they did not ask to join.'],
  ['wa-groups', 'Remove participants', 'DELETE /v1/whatsapp/wa-groups/{groupId}/participants', 'write', 'accountId,body%', ''],
  ['wa-groups', 'Create invite link', 'POST /v1/whatsapp/wa-groups/{groupId}/invite-link', 'write', 'accountId', ''],
  ['wa-groups', 'List join requests', 'GET /v1/whatsapp/wa-groups/{groupId}/join-requests', 'read', 'accountId', ''],
  ['wa-groups', 'Approve join requests', 'POST /v1/whatsapp/wa-groups/{groupId}/join-requests', 'write', 'accountId,body%', ''],
  ['wa-groups', 'Reject join requests', 'DELETE /v1/whatsapp/wa-groups/{groupId}/join-requests', 'write', 'accountId,body%', ''],

  /* ── Broadcasts ─────────────────────────────────────────────────────────────────────────────── */
  ['wa-broadcast', 'List broadcasts', 'GET /v1/broadcasts', 'read', 'limit,status,accountId', ''],
  ['wa-broadcast', 'Create draft', 'POST /v1/broadcasts', 'write', 'accountId,body%', ''],
  ['wa-broadcast', 'Get broadcast', 'GET /v1/broadcasts/{broadcastId}', 'read', '', ''],
  ['wa-broadcast', 'Update broadcast', 'PATCH /v1/broadcasts/{broadcastId}', 'write', 'body%', ''],
  ['wa-broadcast', 'Delete broadcast', 'DELETE /v1/broadcasts/{broadcastId}', 'destroy', '', ''],
  ['wa-broadcast', 'List recipients', 'GET /v1/broadcasts/{broadcastId}/recipients', 'read', 'limit', ''],
  ['wa-broadcast', 'Add recipients', 'POST /v1/broadcasts/{broadcastId}/recipients', 'write', 'body%', ''],
  ['wa-broadcast', 'Send now', 'POST /v1/broadcasts/{broadcastId}/send', 'send', '', 'Delivers to every recipient immediately.'],
  ['wa-broadcast', 'Schedule for later', 'POST /v1/broadcasts/{broadcastId}/schedule', 'send', 'body%', ''],
  ['wa-broadcast', 'Cancel broadcast', 'POST /v1/broadcasts/{broadcastId}/cancel', 'write', '', ''],

  /* ── Sequences ──────────────────────────────────────────────────────────────────────────────── */
  ['wa-sequences', 'List sequences', 'GET /v1/sequences', 'read', 'limit,accountId', ''],
  ['wa-sequences', 'Create sequence', 'POST /v1/sequences', 'write', 'accountId,body%', ''],
  ['wa-sequences', 'Get sequence', 'GET /v1/sequences/{sequenceId}', 'read', '', ''],
  ['wa-sequences', 'Update sequence', 'PATCH /v1/sequences/{sequenceId}', 'write', 'body%', ''],
  ['wa-sequences', 'Delete sequence', 'DELETE /v1/sequences/{sequenceId}', 'destroy', '', ''],
  ['wa-sequences', 'Activate sequence', 'POST /v1/sequences/{sequenceId}/activate', 'send', '', 'Enrolled contacts start receiving steps.'],
  ['wa-sequences', 'Pause sequence', 'POST /v1/sequences/{sequenceId}/pause', 'write', '', ''],
  ['wa-sequences', 'List enrollments', 'GET /v1/sequences/{sequenceId}/enrollments', 'read', 'limit', ''],
  ['wa-sequences', 'Enroll contacts', 'POST /v1/sequences/{sequenceId}/enroll', 'send', 'body%', ''],
  ['wa-sequences', 'Unenroll contact', 'DELETE /v1/sequences/{sequenceId}/enroll/{contactId}', 'write', '', ''],

  /* ── Ice breakers / conversational automation ───────────────────────────────────────────────── */
  ['wa-automation', 'Read ice breakers', 'GET /v1/whatsapp/conversational-automation', 'read', 'accountId', ''],
  ['wa-automation', 'Set ice breakers', 'POST /v1/whatsapp/conversational-automation', 'write', 'accountId,body%', ''],
  ['wa-automation', 'Clear ice breakers', 'DELETE /v1/whatsapp/conversational-automation', 'write', 'accountId', ''],

  /* ── Commerce ───────────────────────────────────────────────────────────────────────────────── */
  ['wa-commerce', 'List linked catalogs', 'GET /v1/whatsapp/catalogs', 'read', 'accountId', ''],
  ['wa-commerce', 'Link a catalog', 'POST /v1/whatsapp/catalogs', 'write', 'accountId,body%', ''],
  ['wa-commerce', 'Unlink a catalog', 'DELETE /v1/whatsapp/catalogs', 'write', 'accountId,body%', ''],
  ['wa-commerce', 'Read commerce settings', 'GET /v1/whatsapp/commerce-settings', 'read', 'accountId', ''],
  ['wa-commerce', 'Update commerce settings', 'PUT /v1/whatsapp/commerce-settings', 'write', 'accountId,body%', ''],

  /* ── Calls ──────────────────────────────────────────────────────────────────────────────────── */
  ['wa-calls', 'Account calling config', 'GET /v1/whatsapp/calling', 'read', 'accountId', ''],
  ['wa-calls', 'Call history', 'GET /v1/whatsapp/calls', 'read', 'accountId,limit,status', ''],
  ['wa-calls', 'Get a call', 'GET /v1/whatsapp/calls/{id}', 'read', 'accountId', ''],
  ['wa-calls', 'Call recording', 'GET /v1/whatsapp/calls/{id}/recording', 'read', 'accountId', ''],
  ['wa-calls', 'Estimate per-minute cost', 'GET /v1/whatsapp/calls/estimate', 'read', 'accountId,destination', ''],
  ['wa-calls', 'Initiate outbound call', 'POST /v1/whatsapp/calls', 'spend', 'accountId,body%', 'Places a real call and bills the carrier leg per minute.'],
  ['wa-calls', 'Number calling config', 'GET /v1/phone-numbers/{id}/whatsapp/calling', 'read', '', ''],
  ['wa-calls', 'Enable calling (number)', 'POST /v1/phone-numbers/{id}/whatsapp/calling', 'write', 'body%', ''],
  ['wa-calls', 'Enable calling (wa number)', 'POST /v1/whatsapp/phone-numbers/{id}/calling', 'write', 'body%', ''],
  ['wa-calls', 'Disable calling (number)', 'DELETE /v1/phone-numbers/{id}/whatsapp/calling', 'write', '', ''],
  ['wa-calls', 'Disable calling (wa number)', 'DELETE /v1/whatsapp/phone-numbers/{id}/calling', 'write', '', ''],
  ['wa-calls', 'Update calling config (number)', 'PATCH /v1/phone-numbers/{id}/whatsapp/calling', 'write', 'body%', ''],
  ['wa-calls', 'Update calling config (wa number)', 'PATCH /v1/whatsapp/phone-numbers/{id}/calling', 'write', 'body%', ''],

  /* ── Safety & quality ───────────────────────────────────────────────────────────────────────── */
  ['wa-safety', 'Number status', 'GET /v1/whatsapp/number-info', 'read', 'accountId', 'Display-name approval, messaging limit and why sending is restricted.'],
  ['wa-safety', 'List blocked users', 'GET /v1/whatsapp/block-users', 'read', 'accountId', ''],
  ['wa-safety', 'Block users', 'POST /v1/whatsapp/block-users', 'write', 'accountId,body%', ''],
  ['wa-safety', 'Unblock users', 'DELETE /v1/whatsapp/block-users', 'write', 'accountId,body%', ''],
  ['wa-safety', 'Is a user blocked', 'GET /v1/whatsapp/block-users/status', 'read', 'accountId,userId', ''],
  ['wa-safety', 'Call permissions', 'GET /v1/whatsapp/call-permissions', 'read', 'accountId', ''],

  /* ── Conversions ────────────────────────────────────────────────────────────────────────────── */
  ['wa-conversions', 'CTWA dataset', 'GET /v1/whatsapp/dataset', 'read', 'accountId', ''],
  ['wa-conversions', 'Provision CTWA dataset', 'POST /v1/whatsapp/dataset', 'write', 'accountId,body%', ''],
  ['wa-conversions', 'List conversion events', 'GET /v1/whatsapp/conversions', 'read', 'accountId,limit,start,end', ''],
  ['wa-conversions', 'Send conversion event', 'POST /v1/whatsapp/conversions', 'write', 'accountId,body%', ''],

  /* ── Account events / sandbox ───────────────────────────────────────────────────────────────── */
  ['wa-events', 'Meta account event feed', 'GET /v1/whatsapp/account-events', 'read', 'accountId,limit', 'Review outcomes, restrictions and alerts as Meta reported them.'],
  ['wa-sandbox', 'Sandbox sessions', 'GET /v1/whatsapp/sandbox/sessions', 'read', 'accountId', ''],
  ['wa-sandbox', 'Start sandbox activation', 'POST /v1/whatsapp/sandbox/sessions', 'write', 'accountId', ''],
  ['wa-sandbox', 'Revoke sandbox session', 'DELETE /v1/whatsapp/sandbox/sessions/{sessionId}', 'write', 'accountId', ''],
  ['wa-media', 'Download inbound media', 'GET /v1/whatsapp/media/{mediaId}', 'read', '', 'Meta keeps inbound media for about seven days, then it is gone for good.'],

  /* ── Numbers & KYC ──────────────────────────────────────────────────────────────────────────── */
  ['wa-numbers', 'Countries with numbers', 'GET /v1/whatsapp/phone-numbers/countries', 'read', '', ''],
  ['wa-numbers', 'Country availability', 'GET /v1/whatsapp/phone-numbers/availability', 'read', 'country', ''],
  ['wa-numbers', 'Search available numbers', 'GET /v1/whatsapp/phone-numbers/available', 'read', 'country,limit,type', ''],
  ['wa-numbers', 'List purchased numbers', 'GET /v1/whatsapp/phone-numbers', 'read', 'profileId,limit,status', ''],
  ['wa-numbers', 'Get a number', 'GET /v1/whatsapp/phone-numbers/{phoneNumberId}', 'read', '', ''],
  ['wa-numbers', 'Purchase a number', 'POST /v1/whatsapp/phone-numbers/purchase', 'spend', 'country!,phoneNumber,body%', 'Recurring monthly charge plus any regulatory program fees.'],
  ['wa-numbers', 'Release a number', 'DELETE /v1/whatsapp/phone-numbers/{phoneNumberId}', 'destroy', '', ''],
  ['wa-numbers', 'Move number to another profile', 'PATCH /v1/whatsapp/phone-numbers/{id}/profile', 'write', 'profileId', ''],
  ['wa-numbers', 'KYC form spec', 'GET /v1/whatsapp/phone-numbers/kyc', 'read', 'country', ''],
  ['wa-numbers', 'Pre-validate KYC address', 'POST /v1/whatsapp/phone-numbers/kyc/validate-address', 'read', 'body%', ''],
  ['wa-numbers', 'Submit KYC', 'POST /v1/whatsapp/phone-numbers/kyc', 'write', 'body%', 'Identity data for a regulated number.'],
  ['wa-numbers', 'Upload KYC document', 'POST /v1/whatsapp/phone-numbers/kyc/upload-document', 'write', 'body%', ''],
  ['wa-numbers', 'Create hosted KYC link', 'POST /v1/whatsapp/phone-numbers/kyc/share', 'write', 'body%', 'The end customer fills it in on their own device.'],
  ['wa-numbers', 'Declined requirements', 'GET /v1/whatsapp/phone-numbers/{id}/remediate', 'read', '', ''],
  ['wa-numbers', 'Resubmit a declined number', 'POST /v1/whatsapp/phone-numbers/{id}/remediate', 'write', 'body%', ''],
  ['wa-numbers', 'Start caller-ID verification', 'POST /v1/phone-numbers/{id}/whatsapp/caller-id-verification', 'write', 'body%', ''],
  ['wa-numbers', 'Confirm caller-ID code', 'POST /v1/phone-numbers/{id}/whatsapp/caller-id-verification/verify', 'write', 'body%', ''],
  ['wa-numbers', 'Request WhatsApp code for a number', 'POST /v1/phone-numbers/{id}/whatsapp/request-code', 'send', 'body%', 'Meta texts a code to that number.'],

  /* ── Pricing & usage ────────────────────────────────────────────────────────────────────────── */
  ['wa-pricing', 'Pricing analytics', 'GET /v1/whatsapp/pricing-analytics', 'read', 'accountId,days,start,end,granularity', 'What Meta billed per conversation category, plus the gateway’s own number and call charges.'],

  /* ── Instagram connect & settings ───────────────────────────────────────────────────────────── */
  ['ig-connect', 'Pages with an Instagram account', 'GET /v1/connect/instagram/select-account', 'read', '', ''],
  ['ig-connect', 'Choose the Page to connect', 'POST /v1/connect/instagram/select-account', 'write', 'body%', ''],
  ['ig-connect', 'Complete OAuth callback', 'POST /v1/connect/{platform}', 'write', 'body%', ''],
  ['ig-connect', 'Business partners of the Page', 'GET /v1/accounts/{accountId}/business-partners', 'read', '', ''],
  ['ig-connect', 'Share the Page with a partner', 'POST /v1/accounts/{accountId}/business-partners', 'write', 'body%', ''],
  ['ig-connect', 'Revoke a partner business', 'DELETE /v1/accounts/{accountId}/business-partners', 'destroy', 'body%', ''],
  ['ig-connect', 'Does a user follow the account', 'GET /v1/accounts/{accountId}/follow-status/{userId}', 'read', '', ''],
  ['ig-connect', 'Read webhook subscription', 'GET /v1/accounts/{accountId}/webhook-subscription', 'read', '', 'Whether Meta is still pushing this account to the gateway — realtime dies silently when it is not.'],
  ['ig-connect', 'Re-subscribe to webhooks', 'POST /v1/accounts/{accountId}/webhook-subscription', 'write', '', 'Re-arms the Meta app subscription for this account.'],
  ['ig-connect', 'Look up a public Business account', 'GET /v1/accounts/{accountId}/instagram/business-discovery', 'read', 'username', ''],

  ['ig-inbox', 'Read DM ice breakers', 'GET /v1/accounts/{accountId}/instagram-ice-breakers', 'read', '', ''],
  ['ig-inbox', 'Set DM ice breakers', 'PUT /v1/accounts/{accountId}/instagram-ice-breakers', 'write', 'body%', ''],
  ['ig-inbox', 'Delete DM ice breakers', 'DELETE /v1/accounts/{accountId}/instagram-ice-breakers', 'write', '', ''],

  /* ── Instagram content ──────────────────────────────────────────────────────────────────────── */
  ['ig-content', 'Active stories', 'GET /v1/accounts/{accountId}/instagram/stories', 'read', '', ''],
  ['ig-content', 'Story insights', 'GET /v1/accounts/{accountId}/instagram/stories/{storyId}/insights', 'read', '', ''],
  ['ig-content', 'Live broadcasts', 'GET /v1/accounts/{accountId}/instagram/live-media', 'read', '', ''],
  ['ig-content', 'Tagged posts', 'GET /v1/accounts/{accountId}/instagram/tags', 'read', 'limit', ''],
  ['ig-content', 'Post collaborators', 'GET /v1/accounts/{accountId}/instagram/media/{mediaId}/collaborators', 'read', '', ''],
  ['ig-content', 'Publishing limit', 'GET /v1/accounts/{accountId}/instagram/publishing-limit', 'read', '', ''],
  ['ig-content', 'Search Reels audio', 'GET /v1/accounts/{accountId}/instagram/audio', 'read', 'q,limit', ''],
  ['ig-content', 'Audio metadata', 'GET /v1/accounts/{accountId}/instagram/audio/{audioId}', 'read', '', ''],

  /* ── Comments ───────────────────────────────────────────────────────────────────────────────── */
  ['ig-comments', 'List commented posts', 'GET /v1/inbox/comments', 'read', 'accountId,limit', ''],
  ['ig-comments', 'Get post comments', 'GET /v1/inbox/comments/{postId}', 'read', 'limit', ''],
  ['ig-comments', 'Reply to a comment', 'POST /v1/inbox/comments/{postId}', 'send', 'message!,body%', 'A public reply on a real post.'],
  ['ig-comments', 'Delete comments', 'DELETE /v1/inbox/comments/{postId}', 'destroy', 'commentId', ''],
  ['ig-comments', 'Hide a comment', 'POST /v1/inbox/comments/{postId}/{commentId}/hide', 'write', '', ''],
  ['ig-comments', 'Unhide a comment', 'DELETE /v1/inbox/comments/{postId}/{commentId}/hide', 'write', '', ''],
  ['ig-comments', 'Like a comment', 'POST /v1/inbox/comments/{postId}/{commentId}/like', 'send', '', ''],
  ['ig-comments', 'Unlike a comment', 'DELETE /v1/inbox/comments/{postId}/{commentId}/like', 'write', '', ''],
  ['ig-comments', 'Private reply to a comment', 'POST /v1/inbox/comments/{postId}/{commentId}/private-reply', 'send', 'message!,body%', 'Messages the commenter in their inbox.'],
  ['ig-comments', 'Like a post', 'POST /v1/inbox/posts/{postId}/like', 'send', '', ''],
  ['ig-comments', 'Unlike a post', 'DELETE /v1/inbox/posts/{postId}/like', 'write', '', ''],

  /* ── Mentions ───────────────────────────────────────────────────────────────────────────────── */
  ['ig-mentions', 'List mentions', 'GET /v1/inbox/mentions', 'read', 'accountId,limit', ''],
  ['ig-mentions', 'Reply to a mention', 'POST /v1/inbox/mentions/reply', 'send', 'body%', ''],
  ['ig-mentions', 'Comment behind a mention', 'GET /v1/accounts/{accountId}/instagram/mentions/comments/{commentId}', 'read', '', ''],
  ['ig-mentions', 'Post behind a mention', 'GET /v1/accounts/{accountId}/instagram/mentions/media/{mediaId}', 'read', '', ''],

  /* ── Comment-to-DM automations ──────────────────────────────────────────────────────────────── */
  ['ig-automations', 'List automations', 'GET /v1/comment-automations', 'read', 'accountId,limit', ''],
  ['ig-automations', 'Create automation', 'POST /v1/comment-automations', 'write', 'accountId,body%', ''],
  ['ig-automations', 'Get automation', 'GET /v1/comment-automations/{automationId}', 'read', '', ''],
  ['ig-automations', 'Update automation', 'PATCH /v1/comment-automations/{automationId}', 'write', 'body%', ''],
  ['ig-automations', 'Delete automation', 'DELETE /v1/comment-automations/{automationId}', 'destroy', '', ''],
  ['ig-automations', 'Automation run logs', 'GET /v1/comment-automations/{automationId}/logs', 'read', 'limit', ''],

  /* ── Publishing ─────────────────────────────────────────────────────────────────────────────── */
  ['pub-posts', 'List posts', 'GET /v1/posts', 'read', 'limit,status,accountId,start,end', ''],
  ['pub-posts', 'Create post', 'POST /v1/posts', 'send', 'body%', 'Schedules or publishes on the platform network.'],
  ['pub-posts', 'Get post', 'GET /v1/posts/{postId}', 'read', '', ''],
  ['pub-posts', 'Update post', 'PUT /v1/posts/{postId}', 'write', 'body%', ''],
  ['pub-posts', 'Delete post', 'DELETE /v1/posts/{postId}', 'destroy', '', ''],
  ['pub-posts', 'Retry a failed post', 'POST /v1/posts/{postId}/retry', 'send', '', ''],
  ['pub-posts', 'Approve or reject a post', 'POST /v1/posts/{postId}/review', 'write', 'body%', ''],
  ['pub-posts', 'Sync an external post', 'POST /v1/posts/sync-external', 'write', 'body%', ''],
  ['pub-posts', 'Bulk upload from CSV', 'POST /v1/posts/bulk-upload', 'write', 'body%', ''],
  ['pub-posts', 'Post authenticity score', 'GET /v1/posts/{postId}/authenticity', 'read', '', ''],
  ['pub-posts', 'Posts published on a platform', 'GET /v1/accounts/{accountId}/posts', 'read', 'limit', ''],

  ['pub-queue', 'List slots', 'GET /v1/queue/slots', 'read', 'profileId', ''],
  ['pub-queue', 'Create slot', 'POST /v1/queue/slots', 'write', 'body%', ''],
  ['pub-queue', 'Update slot', 'PUT /v1/queue/slots', 'write', 'body%', ''],
  ['pub-queue', 'Delete slot', 'DELETE /v1/queue/slots', 'destroy', 'body%', ''],
  ['pub-queue', 'Next free slot', 'GET /v1/queue/next-slot', 'read', 'profileId', ''],
  ['pub-queue', 'Preview upcoming slots', 'POST /v1/queue/preview', 'read', 'body%', ''],

  ['pub-media', 'Get an upload URL', 'POST /v1/media/presign', 'write', 'filename!,contentType!,~size', 'Returns a PUT link and the hosted public URL to hand to the platform.'],
  ['pub-media', 'Prepare media for a platform', 'POST /v1/media/prepare', 'write', 'body%', ''],
  ['pub-media', 'Upload a file directly', 'POST /v1/media/upload-direct', 'write', 'body%', ''],
  ['pub-media', 'Validate post length', 'POST /v1/tools/validate/post-length', 'read', 'body%', ''],
  ['pub-media', 'Validate post content', 'POST /v1/tools/validate/post', 'read', 'body%', ''],
  ['pub-media', 'Validate a media URL', 'POST /v1/tools/validate/media', 'read', 'body%', ''],

  /* ── Inbox analytics (usage features) ───────────────────────────────────────────────────────── */
  ['an-inbox', 'Messaging volume', 'GET /v1/analytics/inbox/volume', 'read', 'accountId,start,end,granularity,platform', ''],
  ['an-inbox', 'Response-time stats', 'GET /v1/analytics/inbox/response-time', 'read', 'accountId,start,end,granularity,platform', ''],
  ['an-inbox', 'Day × hour heatmap', 'GET /v1/analytics/inbox/heatmap', 'read', 'accountId,start,end,platform', ''],
  ['an-inbox', 'Source breakdown', 'GET /v1/analytics/inbox/source-breakdown', 'read', 'accountId,start,end,platform', ''],
  ['an-inbox', 'Top accounts by volume', 'GET /v1/analytics/inbox/top-accounts', 'read', 'start,end,limit,platform', ''],
  ['an-inbox', 'Conversation analytics', 'GET /v1/analytics/inbox/conversations', 'read', 'accountId,start,end,limit', ''],
  ['an-inbox', 'One conversation’s analytics', 'GET /v1/analytics/inbox/conversations/{conversationId}', 'read', '', ''],

  /* ── Social analytics ───────────────────────────────────────────────────────────────────────── */
  ['an-social', 'Post analytics', 'GET /v1/analytics', 'read', 'accountId,limit,start,end', ''],
  ['an-social', 'Post analytics timeline', 'GET /v1/analytics/post-timeline', 'read', 'accountId,days', ''],
  ['an-social', 'Analytics dashboard', 'GET /v1/analytics/dashboard', 'read', 'accountId,days', ''],
  ['an-social', 'Daily aggregated metrics', 'GET /v1/analytics/daily-metrics', 'read', 'accountId,start,end', ''],
  ['an-social', 'Best times to post', 'GET /v1/analytics/best-time', 'read', 'accountId,days', ''],
  ['an-social', 'Content performance decay', 'GET /v1/analytics/content-decay', 'read', 'accountId,limit', ''],
  ['an-social', 'Posting frequency vs engagement', 'GET /v1/analytics/posting-frequency', 'read', 'accountId,days', ''],
  ['an-social', 'Follower stats', 'GET /v1/accounts/follower-stats', 'read', 'accountId', ''],
  ['an-social', 'Follower growth history', 'GET /v1/analytics/instagram/follower-history', 'read', 'accountId,start,end', ''],
  ['an-social', 'Follower demographics', 'GET /v1/analytics/instagram/demographics', 'read', 'accountId', ''],
  ['an-social', 'Online followers', 'GET /v1/analytics/instagram/online-followers', 'read', 'accountId', ''],
  ['an-social', 'Account insights', 'GET /v1/analytics/instagram/account-insights', 'read', 'accountId,period', ''],
  ['an-social', 'Analytics since a cursor', 'GET /v1/analytics/delta', 'read', 'cursor', ''],
  ['an-social', 'Post samples', 'GET /v1/analytics/samples', 'read', 'accountId,limit', ''],
  ['an-social', 'Authenticity scores', 'GET /v1/analytics/authenticity', 'read', 'limit', ''],
  ['an-social', 'List tracking windows', 'GET /v1/analytics/tracking', 'read', 'limit,status', ''],
  ['an-social', 'Get a tracking window', 'GET /v1/analytics/tracking/{windowId}', 'read', '', ''],
  ['an-social', 'Open a tracking window', 'POST /v1/analytics/tracking', 'write', 'body%', ''],
  ['an-social', 'Cancel a tracking window', 'DELETE /v1/analytics/tracking/{windowId}', 'destroy', '', ''],

  /* ── Workspace ──────────────────────────────────────────────────────────────────────────────── */
  ['core-accounts', 'List connected accounts', 'GET /v1/accounts', 'read', 'platform,profileId', ''],
  ['core-accounts', 'Account health sweep', 'GET /v1/accounts/health', 'read', 'platform', ''],
  ['core-accounts', 'List profiles', 'GET /v1/profiles', 'read', '', ''],
  ['core-accounts', 'Gateway usage counters', 'GET /v1/usage-stats', 'read', '', ''],
];

module.exports = { GROUPS, P, ROWS };
