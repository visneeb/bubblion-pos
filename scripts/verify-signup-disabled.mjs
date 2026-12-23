// Probe: public sign-up and anonymous sign-in must be rejected (see OPERATIONS.md section 2).
// Usage: node --env-file=.env.local scripts/verify-signup-disabled.mjs
// Caution: if the project is misconfigured the probe CREATES a user. Delete it in the Dashboard and exit code is 1.
const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key)
  throw new Error(
    "VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are required",
  );

async function post(path, body) {
  const res = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const email = `probe-${Date.now()}@example.com`;
const signup = await post("signup", { email, password: crypto.randomUUID() });
const anon = await post("signup", {}); // empty body = anonymous sign-in

const signupOk =
  signup.status >= 400 && signup.body.error_code === "signup_disabled";
const anonOk = anon.status >= 400 && !anon.body.access_token;
console.log(
  `signup: HTTP ${signup.status} ${signup.body.error_code ?? ""} -> ${signupOk ? "OK (blocked)" : "FAIL"}`,
);
console.log(
  `anonymous: HTTP ${anon.status} ${anon.body.error_code ?? ""} -> ${anonOk ? "OK (blocked)" : "FAIL"}`,
);
if (!signupOk || !anonOk) {
  console.error(
    `Sign-up is OPEN. Delete any user "${email}" and fix Auth settings.`,
  );
  process.exit(1);
}
