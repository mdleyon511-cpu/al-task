-- Phase 06: canonical identifiers (percent-decoding, Facebook id links, DID) and global duplicate protection.
begin;
select plan(25);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000a01', 'i1@example.test'),
  ('00000000-0000-0000-0000-000000000a02', 'i2@example.test'),
  ('00000000-0000-0000-0000-000000000a03', 'i3@example.test');

-- normalizer behaviour
select is(private.normalize_network_identifier('한글'), '한글', 'N1. a literal Unicode handle');
select is(private.normalize_network_identifier('https://www.youtube.com/@%ED%95%9C%EA%B8%80'), '한글', 'N2. the browser-encoded link has the SAME identity');
select is(private.normalize_network_identifier('https://www.youtube.com/@%ed%95%9c%ea%b8%80/'), '한글', 'N3. lower-case hex and a trailing slash');
select is(private.normalize_network_identifier('foo%ZZ'), 'foo%zz', 'N4. a malformed escape is kept as typed');
select is(private.normalize_network_identifier('%FF%FE'), '%ff%fe', 'N5. invalid UTF-8 is kept as typed');
select is(private.normalize_network_identifier('a%2Fb'), 'a%2fb', 'N6. an encoded slash is NOT turned into a path separator');
select is(private.normalize_network_identifier('a%20b'), 'a%20b', 'N7. an encoded space is NOT introduced');
select is(private.normalize_network_identifier('a%00b'), 'a%00b', 'N8. an encoded control character is NOT introduced');
select is(private.normalize_network_identifier('https://t.me/Durov'), 'durov', 'N9. ASCII behaviour is unchanged');
select is(private.normalize_network_identifier('https://twitter.com/@X?s=1#a'), 'x', 'N10. query, fragment and @ are unchanged');
select is(private.normalize_network_identifier('https://www.facebook.com/profile.php?id=100012345678'), 'profile.php?id=100012345678', 'N11. a Facebook numeric profile keeps its id');
select is(private.normalize_network_identifier('https://m.facebook.com/profile.php?foo=1&id=42'), 'profile.php?id=42', 'N12. the id is found among other query parameters');
select is(private.normalize_network_identifier('https://www.facebook.com/zuck'), 'zuck', 'N13. vanity Facebook links are unchanged');
select is(private.normalize_network_identifier('https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx'), 'did:plc:abcdefghijklmnopqrstuvwx', 'N14. a Bluesky DID link keeps the DID');

-- duplicate protection end to end
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}';
select lives_ok($$select public.submit_network_account((select id from public.networks where slug = 'youtube'), null, 'https://www.youtube.com/@%ED%95%9C%EA%B8%80', true, true)$$, 'D1. user 1 links a non-Latin channel through the encoded link');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000a02","role":"authenticated"}';
select throws_ok($$select public.submit_network_account((select id from public.networks where slug = 'youtube'), '한글', null, true, true)$$, '23505', 'network_account_already_linked', 'D2. user 2 cannot link the SAME channel by typing the Unicode name');
select throws_ok($$select public.submit_network_account((select id from public.networks where slug = 'youtube'), '다른', 'https://www.youtube.com/@%ED%95%9C%EA%B8%80', true, true)$$, '23514', 'username_and_url_mismatch', 'D3. a username and link of different channels are refused');
select lives_ok($$select public.submit_network_account((select id from public.networks where slug = 'facebook'), null, 'https://www.facebook.com/profile.php?id=100012345678', true, true)$$, 'D4. user 2 links a Facebook numeric profile');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000a03","role":"authenticated"}';
select throws_ok($$select public.submit_network_account((select id from public.networks where slug = 'facebook'), null, 'https://www.facebook.com/profile.php?id=100012345678', true, true)$$, '23505', 'network_account_already_linked', 'D5. the same numeric profile cannot be linked twice');
select lives_ok($$select public.submit_network_account((select id from public.networks where slug = 'facebook'), null, 'https://www.facebook.com/profile.php?id=100099999999', true, true)$$, 'D6. a DIFFERENT numeric profile is allowed (no collapse to "profile.php")');
reset role;
select is((select normalized_identifier from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000a01'), '한글', 'D7. the stored identity is the decoded form');
select is((select count(*) from public.user_network_accounts where normalized_identifier = 'profile.php'), 0::bigint, 'D8. no account collapsed to the bare "profile.php"');
select is((select count(*) from private.identifier_backfill_log), 0::bigint, 'D9. on a clean database the backfill log is empty (nothing was rewritten)');
select is((select provolatile::text from pg_proc where proname = 'normalize_network_identifier' and pronamespace = 'private'::regnamespace), 's', 'D10. the function is STABLE (convert_from is not immutable); no index depends on it');
select is((select count(*) from pg_index i join pg_class c on c.oid = i.indexrelid where pg_get_indexdef(i.indexrelid) ilike '%normalize_network_identifier%'), 0::bigint, 'D11. no index expression calls the normalizer');
select * from finish();
rollback;
