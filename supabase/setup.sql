-- ============================================================
-- 바이브 코딩 실전 과정 연수 웹앱 — Supabase 설정 (한 번만 실행)
-- Supabase 대시보드 → SQL Editor → 이 내용을 전부 붙여넣고 Run
-- 여러 번 실행해도 안전하도록 작성했습니다.
-- ============================================================

-- 관리자 계정 메일(로그인 아이디 admin 에 해당). 바꾸려면 index.html 의 ADMIN_EMAIL 도 같이 바꾸세요.
create or replace function public.admin_email() returns text
language sql immutable as $$ select 'admin@users.vibe-lms.app'::text $$;

create or replace function public.is_admin() returns boolean
language sql stable as $$ select coalesce(auth.jwt()->>'email','') = public.admin_email() $$;

-- 1) 표 만들기 -------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  login_id text unique not null,
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.progress (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.answers (
  user_id uuid not null references auth.users on delete cascade,
  key text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  lesson text,
  track text,
  note text,
  file_name text,
  path text not null,
  size bigint,
  ctype text,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  n int not null default 0,
  primary key (user_id, day)
);

-- 2) 가입하면 프로필 자동 생성 (아이디 = 로그인 메일 앞부분) ------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare lid text;
begin
  if new.email = public.admin_email() then
    insert into public.profiles(id, login_id, name, email) values (new.id, 'admin', '관리자', null)
    on conflict (id) do nothing;
    return new;
  end if;
  lid := lower(split_part(new.email, '@', 1));
  if lid = 'admin' then raise exception '사용할 수 없는 아이디입니다'; end if;
  insert into public.profiles(id, login_id, name, email)
  values (new.id, lid,
          left(coalesce(nullif(new.raw_user_meta_data->>'name',''), lid), 30),
          left(new.raw_user_meta_data->>'real_email', 80))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- 3) 보안 규칙: 내 기록만 보고 쓰기, 관리자는 전체 읽기 ------------
alter table public.profiles    enable row level security;
alter table public.progress    enable row level security;
alter table public.answers     enable row level security;
alter table public.submissions enable row level security;
alter table public.ai_usage    enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "progress read" on public.progress;
drop policy if exists "progress insert" on public.progress;
drop policy if exists "progress update" on public.progress;
create policy "progress read" on public.progress for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "progress insert" on public.progress for insert to authenticated with check (user_id = auth.uid());
create policy "progress update" on public.progress for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "answers read" on public.answers;
drop policy if exists "answers insert" on public.answers;
drop policy if exists "answers update" on public.answers;
create policy "answers read" on public.answers for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "answers insert" on public.answers for insert to authenticated with check (user_id = auth.uid());
create policy "answers update" on public.answers for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "subs read" on public.submissions;
drop policy if exists "subs insert" on public.submissions;
drop policy if exists "subs delete" on public.submissions;
create policy "subs read" on public.submissions for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "subs insert" on public.submissions for insert to authenticated with check (user_id = auth.uid());
create policy "subs delete" on public.submissions for delete to authenticated using (user_id = auth.uid() or public.is_admin());

grant select on public.profiles to authenticated;
grant select, insert, update on public.progress to authenticated;
grant select, insert, update on public.answers to authenticated;
grant select, insert, delete on public.submissions to authenticated;
revoke all on public.ai_usage from anon, authenticated;

-- 4) AI 사용 횟수 제한 (하루 한도, 한국 시간 기준) -----------------
create or replace function public.ai_bump(lim int) returns boolean
language plpgsql security definer set search_path = public as $$
declare c int;
begin
  if auth.uid() is null then return false; end if;
  insert into public.ai_usage(user_id, day, n)
  values (auth.uid(), (now() at time zone 'Asia/Seoul')::date, 1)
  on conflict (user_id, day) do update set n = public.ai_usage.n + 1
  returning n into c;
  return c <= lim or public.is_admin();
end $$;
revoke all on function public.ai_bump(int) from public, anon;
grant execute on function public.ai_bump(int) to authenticated;

-- 5) 과제 파일 저장소 (비공개, 32MB) --------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('submissions', 'submissions', false, 33554432)
on conflict (id) do nothing;

drop policy if exists "sub files insert own" on storage.objects;
drop policy if exists "sub files read own or admin" on storage.objects;
drop policy if exists "sub files delete own" on storage.objects;
create policy "sub files insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'submissions' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sub files read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'submissions' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy "sub files delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'submissions' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

select '설정 완료' as result;
