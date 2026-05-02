-- Seed data for local development and demos.
-- Only used by the Inbox Ops Agent workflow (customers + knowledge base).

insert into customers (id, email, name, plan) values
  ('cus_001', 'alice@example.com',   'Alice Chen',      'pro'),
  ('cus_002', 'bob@example.com',     'Bob Martinez',    'free'),
  ('cus_003', 'carol@example.com',   'Carol Nguyen',    'enterprise'),
  ('cus_004', 'dave@example.com',    'Dave Patel',      'free'),
  ('cus_005', 'erin@example.com',    'Erin Okafor',     'pro'),
  ('cus_006', 'frank@example.com',   'Frank Lindgren',  'pro'),
  ('cus_007', 'gina@example.com',    'Gina Ruiz',       'free'),
  ('cus_008', 'hank@example.com',    'Hank Williams',   'enterprise'),
  ('cus_009', 'ivy@example.com',     'Ivy Tanaka',      'pro'),
  ('cus_010', 'jake@example.com',    'Jake Brown',      'free')
on conflict (id) do nothing;

insert into knowledge_base (title, body, tags) values
  ('How to reset your password',
   'Go to Settings then Security. Click Reset password. You will receive an email with a link. The link expires in 24 hours.',
   array['account','password']),
  ('Billing cycle and invoices',
   'Subscriptions renew on the same day each month. Invoices are emailed to the billing contact on file within 24 hours of renewal. You can download past invoices from Billing then Invoice history.',
   array['billing','invoices']),
  ('Upgrading and downgrading plans',
   'To change your plan, go to Billing then Change plan. Upgrades are prorated and effective immediately. Downgrades take effect at the next billing cycle.',
   array['billing','plans']),
  ('Two-factor authentication',
   'Enable 2FA at Settings then Security then Two-factor authentication. We support TOTP apps like 1Password, Authy, and Google Authenticator. Save your recovery codes in a safe place.',
   array['account','security']),
  ('API rate limits',
   'Free plans are limited to 60 requests per minute. Pro plans have 600 rpm. Enterprise is custom. Rate limit headers are returned on every response.',
   array['api','limits']),
  ('Exporting your data',
   'You can export all your data as JSON from Settings then Data export. The export is prepared asynchronously; you will get an email when the download link is ready.',
   array['account','data']),
  ('Cancelling your subscription',
   'Go to Billing then Cancel subscription. Your access continues until the end of the current billing period. Data is retained for 30 days after cancellation.',
   array['billing','cancellation']),
  ('Inviting team members',
   'Admins can invite users from Team then Invite. Each seat is billed separately on paid plans. Invitations expire after 7 days.',
   array['team','account']),
  ('SSO and SAML',
   'SSO is available on Enterprise plans. Contact support@example.com to configure SAML with your identity provider. We support Okta, Azure AD, and Google Workspace.',
   array['enterprise','sso']),
  ('Reporting a bug',
   'Please include: steps to reproduce, expected result, actual result, browser and version, and a screenshot if applicable. Bugs are triaged within one business day.',
   array['bug','support'])
on conflict do nothing;
