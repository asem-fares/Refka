-- Refka v1.3, part 1a: per-gym region. Countries, gyms.timezone / week_start, time helpers in the gym's zone,
-- phone numbers by country, countries_list and owner_region_set. Egypt stays the default, so existing data is unchanged.
-- Re-runnable; deletes nothing. The functions that used a fixed zone are re-defined in 0016.

-- ---------------------------------------------------------------- countries (reference data, one source of truth:
-- tools/gen-countries.js writes app/lib/countries.js from the insert below; keep one row per line)
create table if not exists public.rf_countries (
  code       text primary key check (code ~ '^[A-Z]{2}$'),
  dial       text not null check (dial ~ '^[0-9]{1,4}$'),
  trunk      text not null default '' check (trunk ~ '^[0-9]{0,2}$'),
  currency   text not null check (currency ~ '^[A-Z]{3}$'),
  tz         text not null,
  week_start smallint not null check (week_start between 0 and 6),
  name_en    text not null,
  name_ar    text not null,
  lang       text not null default 'en' check (lang in ('ar', 'en'))
);
alter table public.rf_countries enable row level security;

insert into public.rf_countries (code, dial, trunk, currency, tz, week_start, name_en, name_ar, lang) values
  ('EG', '20', '0', 'EGP', 'Africa/Cairo', 6, 'Egypt', 'مصر', 'ar'),
  ('SA', '966', '0', 'SAR', 'Asia/Riyadh', 0, 'Saudi Arabia', 'السعودية', 'ar'),
  ('AE', '971', '0', 'AED', 'Asia/Dubai', 1, 'United Arab Emirates', 'الإمارات', 'ar'),
  ('QA', '974', '', 'QAR', 'Asia/Qatar', 0, 'Qatar', 'قطر', 'ar'),
  ('KW', '965', '', 'KWD', 'Asia/Kuwait', 0, 'Kuwait', 'الكويت', 'ar'),
  ('BH', '973', '', 'BHD', 'Asia/Bahrain', 0, 'Bahrain', 'البحرين', 'ar'),
  ('OM', '968', '', 'OMR', 'Asia/Muscat', 0, 'Oman', 'عُمان', 'ar'),
  ('JO', '962', '0', 'JOD', 'Asia/Amman', 6, 'Jordan', 'الأردن', 'ar'),
  ('LB', '961', '0', 'LBP', 'Asia/Beirut', 1, 'Lebanon', 'لبنان', 'ar'),
  ('SY', '963', '0', 'SYP', 'Asia/Damascus', 6, 'Syria', 'سوريا', 'ar'),
  ('IQ', '964', '0', 'IQD', 'Asia/Baghdad', 6, 'Iraq', 'العراق', 'ar'),
  ('PS', '970', '0', 'ILS', 'Asia/Hebron', 6, 'Palestine', 'فلسطين', 'ar'),
  ('YE', '967', '0', 'YER', 'Asia/Aden', 6, 'Yemen', 'اليمن', 'ar'),
  ('LY', '218', '0', 'LYD', 'Africa/Tripoli', 6, 'Libya', 'ليبيا', 'ar'),
  ('TN', '216', '', 'TND', 'Africa/Tunis', 1, 'Tunisia', 'تونس', 'ar'),
  ('DZ', '213', '0', 'DZD', 'Africa/Algiers', 6, 'Algeria', 'الجزائر', 'ar'),
  ('MA', '212', '0', 'MAD', 'Africa/Casablanca', 1, 'Morocco', 'المغرب', 'ar'),
  ('MR', '222', '', 'MRU', 'Africa/Nouakchott', 1, 'Mauritania', 'موريتانيا', 'ar'),
  ('SD', '249', '0', 'SDG', 'Africa/Khartoum', 6, 'Sudan', 'السودان', 'ar'),
  ('SO', '252', '0', 'SOS', 'Africa/Mogadishu', 6, 'Somalia', 'الصومال', 'ar'),
  ('DJ', '253', '', 'DJF', 'Africa/Djibouti', 6, 'Djibouti', 'جيبوتي', 'ar'),
  ('KM', '269', '', 'KMF', 'Indian/Comoro', 6, 'Comoros', 'جزر القمر', 'ar'),
  ('TR', '90', '0', 'TRY', 'Europe/Istanbul', 1, 'Turkey', 'تركيا', 'en'),
  ('IR', '98', '0', 'IRR', 'Asia/Tehran', 6, 'Iran', 'إيران', 'en'),
  ('PK', '92', '0', 'PKR', 'Asia/Karachi', 1, 'Pakistan', 'باكستان', 'en'),
  ('IN', '91', '0', 'INR', 'Asia/Kolkata', 0, 'India', 'الهند', 'en'),
  ('AT', '43', '0', 'EUR', 'Europe/Vienna', 1, 'Austria', 'النمسا', 'en'),
  ('BE', '32', '0', 'EUR', 'Europe/Brussels', 1, 'Belgium', 'بلجيكا', 'en'),
  ('BG', '359', '0', 'EUR', 'Europe/Sofia', 1, 'Bulgaria', 'بلغاريا', 'en'),
  ('HR', '385', '0', 'EUR', 'Europe/Zagreb', 1, 'Croatia', 'كرواتيا', 'en'),
  ('CY', '357', '', 'EUR', 'Asia/Nicosia', 1, 'Cyprus', 'قبرص', 'en'),
  ('CZ', '420', '', 'CZK', 'Europe/Prague', 1, 'Czechia', 'التشيك', 'en'),
  ('DK', '45', '', 'DKK', 'Europe/Copenhagen', 1, 'Denmark', 'الدنمارك', 'en'),
  ('EE', '372', '', 'EUR', 'Europe/Tallinn', 1, 'Estonia', 'إستونيا', 'en'),
  ('FI', '358', '0', 'EUR', 'Europe/Helsinki', 1, 'Finland', 'فنلندا', 'en'),
  ('FR', '33', '0', 'EUR', 'Europe/Paris', 1, 'France', 'فرنسا', 'en'),
  ('DE', '49', '0', 'EUR', 'Europe/Berlin', 1, 'Germany', 'ألمانيا', 'en'),
  ('GR', '30', '', 'EUR', 'Europe/Athens', 1, 'Greece', 'اليونان', 'en'),
  ('HU', '36', '06', 'HUF', 'Europe/Budapest', 1, 'Hungary', 'المجر', 'en'),
  ('IE', '353', '0', 'EUR', 'Europe/Dublin', 1, 'Ireland', 'أيرلندا', 'en'),
  ('IT', '39', '', 'EUR', 'Europe/Rome', 1, 'Italy', 'إيطاليا', 'en'),
  ('LV', '371', '', 'EUR', 'Europe/Riga', 1, 'Latvia', 'لاتفيا', 'en'),
  ('LT', '370', '0', 'EUR', 'Europe/Vilnius', 1, 'Lithuania', 'ليتوانيا', 'en'),
  ('LU', '352', '', 'EUR', 'Europe/Luxembourg', 1, 'Luxembourg', 'لوكسمبورغ', 'en'),
  ('MT', '356', '', 'EUR', 'Europe/Malta', 1, 'Malta', 'مالطا', 'en'),
  ('NL', '31', '0', 'EUR', 'Europe/Amsterdam', 1, 'Netherlands', 'هولندا', 'en'),
  ('PL', '48', '', 'PLN', 'Europe/Warsaw', 1, 'Poland', 'بولندا', 'en'),
  ('PT', '351', '', 'EUR', 'Europe/Lisbon', 1, 'Portugal', 'البرتغال', 'en'),
  ('RO', '40', '0', 'RON', 'Europe/Bucharest', 1, 'Romania', 'رومانيا', 'en'),
  ('SK', '421', '0', 'EUR', 'Europe/Bratislava', 1, 'Slovakia', 'سلوفاكيا', 'en'),
  ('SI', '386', '0', 'EUR', 'Europe/Ljubljana', 1, 'Slovenia', 'سلوفينيا', 'en'),
  ('ES', '34', '', 'EUR', 'Europe/Madrid', 1, 'Spain', 'إسبانيا', 'en'),
  ('SE', '46', '0', 'SEK', 'Europe/Stockholm', 1, 'Sweden', 'السويد', 'en'),
  ('GB', '44', '0', 'GBP', 'Europe/London', 1, 'United Kingdom', 'المملكة المتحدة', 'en'),
  ('NO', '47', '', 'NOK', 'Europe/Oslo', 1, 'Norway', 'النرويج', 'en'),
  ('CH', '41', '0', 'CHF', 'Europe/Zurich', 1, 'Switzerland', 'سويسرا', 'en'),
  ('AL', '355', '0', 'ALL', 'Europe/Tirane', 1, 'Albania', 'ألبانيا', 'en'),
  ('US', '1', '1', 'USD', 'America/New_York', 0, 'United States', 'الولايات المتحدة', 'en'),
  ('CA', '1', '1', 'CAD', 'America/Toronto', 0, 'Canada', 'كندا', 'en'),
  ('MX', '52', '', 'MXN', 'America/Mexico_City', 0, 'Mexico', 'المكسيك', 'en'),
  ('BR', '55', '0', 'BRL', 'America/Sao_Paulo', 0, 'Brazil', 'البرازيل', 'en'),
  ('AR', '54', '0', 'ARS', 'America/Argentina/Buenos_Aires', 1, 'Argentina', 'الأرجنتين', 'en'),
  ('NG', '234', '0', 'NGN', 'Africa/Lagos', 1, 'Nigeria', 'نيجيريا', 'en'),
  ('KE', '254', '0', 'KES', 'Africa/Nairobi', 1, 'Kenya', 'كينيا', 'en'),
  ('ZA', '27', '0', 'ZAR', 'Africa/Johannesburg', 1, 'South Africa', 'جنوب أفريقيا', 'en'),
  ('AU', '61', '0', 'AUD', 'Australia/Sydney', 1, 'Australia', 'أستراليا', 'en'),
  ('NZ', '64', '0', 'NZD', 'Pacific/Auckland', 1, 'New Zealand', 'نيوزيلندا', 'en'),
  ('SG', '65', '', 'SGD', 'Asia/Singapore', 1, 'Singapore', 'سنغافورة', 'en'),
  ('MY', '60', '0', 'MYR', 'Asia/Kuala_Lumpur', 1, 'Malaysia', 'ماليزيا', 'en'),
  ('ID', '62', '0', 'IDR', 'Asia/Jakarta', 1, 'Indonesia', 'إندونيسيا', 'en'),
  ('JP', '81', '0', 'JPY', 'Asia/Tokyo', 0, 'Japan', 'اليابان', 'en'),
  ('KR', '82', '0', 'KRW', 'Asia/Seoul', 0, 'South Korea', 'كوريا الجنوبية', 'en')
on conflict (code) do update set dial = excluded.dial, trunk = excluded.trunk, currency = excluded.currency, tz = excluded.tz,
  week_start = excluded.week_start, name_en = excluded.name_en, name_ar = excluded.name_ar, lang = excluded.lang;

-- ---------------------------------------------------------------- gyms: time zone and week start
alter table public.gyms add column if not exists timezone text not null default 'Africa/Cairo';
alter table public.gyms add column if not exists week_start smallint not null default 6;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.gyms'::regclass and conname = 'gyms_v13_check') then
    alter table public.gyms add constraint gyms_v13_check check (
      week_start between 0 and 6 and char_length(timezone) between 1 and 64 and currency ~ '^[A-Z]{3}$');
  end if;
end $$;

-- ---------------------------------------------------------------- time in the gym's zone
-- The zone of a gym; for an unknown gym (or null) the default country's zone.
create or replace function public.rf_tz(p_gym uuid) returns text
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce((select g.timezone from public.gyms g where g.id = p_gym),
                  (select c.tz from public.rf_countries c where c.code = 'EG'), 'UTC')
$$;

-- today in the gym's zone
create or replace function public.rf_today(p_gym uuid) returns date
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select (now() at time zone public.rf_tz(p_gym))::date
$$;

-- kept for backward compatibility (the default zone); no gym-scoped function calls it
create or replace function public.rf_today() returns date
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select (now() at time zone public.rf_tz(null))::date
$$;

-- the first instant of a local day of a gym
create or replace function public.rf_day_start(p_gym uuid, p_day date) returns timestamptz
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select p_day::timestamp at time zone public.rf_tz(p_gym)
$$;

-- the same two for code that already holds the zone (one lookup per call instead of one per row)
create or replace function public.rf_local_day(p_tz text, p timestamptz) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select (p at time zone p_tz)::date
$$;

create or replace function public.rf_tz_start(p_tz text, p_day date) returns timestamptz
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select p_day::timestamp at time zone p_tz
$$;

-- QR v2 / staff codes: the day of a bucket is the gym-local date of its first second
create or replace function public.rf_bucket_day(p_tz text, p_seconds bigint) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select (to_timestamp(p_seconds) at time zone p_tz)::date
$$;

create or replace function public.rf_qr2_token(p_secret text, p_tz text, p_membership uuid, p_bucket bigint) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select 'rf2.' || p_membership::text || '.' || p_bucket::text || '.'
         || public.rf_qr2_sig(public.rf_day_key(p_secret, public.rf_bucket_day(p_tz, p_bucket * 60)), p_membership, p_bucket)
$$;

create or replace function public.rf_staff_sig(p_secret text, p_tz text, p_bucket bigint) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select substr(encode(hmac(convert_to('stf:' || p_bucket::text, 'UTF8'),
                            decode(public.rf_day_key(p_secret, public.rf_bucket_day(p_tz, p_bucket * 30)), 'hex'), 'sha256'), 'hex'), 1, 32)
$$;

-- the shift window of one local day: earliest start and latest end of the blocks that cover that weekday
create or replace function public.rf_shift_window(p_shift jsonb, p_day date, p_tz text, out w_start timestamptz, out w_end timestamptz)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare b jsonb; v_dow int; s int; e int; v_s timestamptz; v_e timestamptz;
begin
  w_start := null; w_end := null;
  if p_shift is null or jsonb_typeof(p_shift) <> 'array' then return; end if;
  v_dow := extract(dow from p_day)::int;
  for b in select * from jsonb_array_elements(p_shift) loop
    if exists (select 1 from jsonb_array_elements(b -> 'days') d where (d #>> '{}')::int = v_dow) then
      s := rf_hhmm(b ->> 'start');
      e := rf_hhmm(b ->> 'end');
      if e <= s then e := e + 1440; end if;
      v_s := (p_day::timestamp + make_interval(mins => s)) at time zone p_tz;
      v_e := (p_day::timestamp + make_interval(mins => e)) at time zone p_tz;
      if w_start is null or v_s < w_start then w_start := v_s; end if;
      if w_end is null or v_e > w_end then w_end := v_e; end if;
    end if;
  end loop;
end $$;

-- the helpers above replace these (they held a fixed zone)
drop function if exists public.rf_day_start();
drop function if exists public.rf_cairo_day(timestamptz);
drop function if exists public.rf_qr2_token(text, uuid, bigint);
drop function if exists public.rf_staff_sig(text, bigint);
drop function if exists public.rf_bucket_day(bigint);
drop function if exists public.rf_shift_window(jsonb, date);

-- ---------------------------------------------------------------- phone numbers by country
-- Same rule as app/lib/api.js phoneDigits(). EG keeps the v1 rule exactly (00 dropped, 01xxxxxxxxx -> 201xxxxxxxxx,
-- anything else already international). Other countries: a leading 00 or + means international; otherwise one leading
-- trunk prefix is dropped and the dial code put in front. Result +<10..15 digits> or null.
drop function if exists public.rf_phone(text);
create or replace function public.rf_phone(p text, p_country text default 'EG') returns text
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare d text; c rf_countries;
begin
  if p is null or char_length(p) > 40 then return null; end if;
  d := regexp_replace(p, '[^0-9]', '', 'g');
  select * into c from rf_countries where code = upper(coalesce(p_country, 'EG'));
  if not found or c.code = 'EG' then
    if d like '00%' then d := substr(d, 3); end if;
    if d ~ '^01[0-9]{9}$' then d := '2' || d; end if;
  elsif d like '00%' then
    d := substr(d, 3);
  elsif btrim(p) not like '+%' and d <> '' then
    if c.trunk <> '' and d like c.trunk || '%' then d := substr(d, char_length(c.trunk) + 1); end if;
    d := c.dial || d;
  end if;
  if d !~ '^[0-9]{10,15}$' then return null; end if;
  return '+' || d;
end $$;

-- ---------------------------------------------------------------- region of a gym in every gym json
create or replace function public.rf_gym_region(g public.gyms) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('country', g.country, 'currency', g.currency, 'timezone', g.timezone,
    'week_start', g.week_start, 'dial', (select c.dial from public.rf_countries c where c.code = g.country))
$$;

create or replace function public.rf_gym_json(g public.gyms) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'name_ar', g.name_ar,
    'brand', g.brand, 'settings', g.settings, 'pay', g.pay,
    'status', g.status, 'created_at', g.created_at, 'geo', g.geo) || public.rf_gym_region(g)
$$;

-- the first language of a gym (notices fall back to it when the member never chose one)
create or replace function public.rf_gym_lang(g public.gyms) returns text
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce((select c.lang from public.rf_countries c where c.code = g.country), 'en')
$$;

-- ---------------------------------------------------------------- RPCs
create or replace function public.countries_list() returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'dial', c.dial, 'trunk', c.trunk, 'currency', c.currency,
           'tz', c.tz, 'week_start', c.week_start, 'name_en', c.name_en, 'name_ar', c.name_ar, 'lang', c.lang)
           order by c.code <> 'EG', c.name_en), '[]'::jsonb)
  from public.rf_countries c
$$;

-- p: {country?, timezone?, currency?, week_start?}. Any time; a new country applies to phone numbers entered after it.
create or replace function public.owner_region_set(p jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_old jsonb; t text;
begin
  g := rf_gym_for(p_gym, 'settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('country', 'timezone', 'currency', 'week_start')) then
    raise exception 'bad_input';
  end if;
  v_old := rf_gym_region(g);
  if p ? 'country' then
    t := upper(btrim(coalesce(p ->> 'country', '')));
    if jsonb_typeof(p -> 'country') <> 'string' or not exists (select 1 from rf_countries where code = t) then
      raise exception 'bad_country';
    end if;
    g.country := t;
  end if;
  if p ? 'timezone' then
    t := btrim(coalesce(p ->> 'timezone', ''));
    if jsonb_typeof(p -> 'timezone') <> 'string' or char_length(t) not between 1 and 64
       or not exists (select 1 from pg_timezone_names where name = t) then
      raise exception 'bad_timezone';
    end if;
    g.timezone := t;
  end if;
  if p ? 'currency' then
    t := upper(btrim(coalesce(p ->> 'currency', '')));
    if jsonb_typeof(p -> 'currency') <> 'string' or t !~ '^[A-Z]{3}$' then raise exception 'bad_currency'; end if;
    g.currency := t;
  end if;
  if p ? 'week_start' then
    if jsonb_typeof(p -> 'week_start') <> 'number' or (p ->> 'week_start') !~ '^[0-6]$' then raise exception 'bad_input'; end if;
    g.week_start := (p ->> 'week_start')::smallint;
  end if;
  update gyms set country = g.country, timezone = g.timezone, currency = g.currency, week_start = g.week_start
  where id = g.id returning * into g;
  perform rf_audit(g.id, 'region_set', null, jsonb_build_object('from', v_old, 'to', rf_gym_region(g)));
  return rf_gym_json(g);
end $$;
