const crypto = require("node:crypto");
const googleCalendarOAuthClient = require("../config/googleCalendarOAuth");
const pool = require("../config/db");
const { encryptToken, decryptToken } = require("../utils/calendarTokenCrypto");

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";
const STATE_TTL_MS = 10 * 60 * 1000;

function signState(userId, timestamp, nonce) {
  const payload = `${userId}.${timestamp}.${nonce}`;
  const signature = crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function verifyState(state) {
  if (typeof state !== "string") return null;
  const [userId, timestampValue, nonce, signature, ...extra] = state.split(".");
  const timestamp = Number(timestampValue);
  if (
    extra.length ||
    !/^\d+$/.test(userId || "") ||
    !Number.isFinite(timestamp) ||
    !nonce ||
    !signature ||
    Date.now() - timestamp < 0 ||
    Date.now() - timestamp > STATE_TTL_MS
  ) return null;

  const payload = `${userId}.${timestampValue}.${nonce}`;
  const expected = crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update(payload)
    .digest();
  const received = Buffer.from(signature, "base64url");
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return null;
  }
  return userId;
}

function getFrontendUrl() {
  return (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
}

function startCalendarConnect(req, res) {
  const state = signState(req.userId, Date.now(), crypto.randomBytes(24).toString("hex"));
  const authorizationUrl = googleCalendarOAuthClient.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: ["openid", "email", CALENDAR_SCOPE],
    state,
  });
  return res.redirect(authorizationUrl);
}

async function finishCalendarConnect(req, res) {
  const frontendUrl = getFrontendUrl();
  const userId = verifyState(req.query.state);
  if (!userId) {
    return res.redirect(`${frontendUrl}/dashboard?calendar=error&reason=invalid_state`);
  }
  if (req.query.error) {
    return res.redirect(`${frontendUrl}/dashboard?calendar=error&reason=denied`);
  }
  if (!req.query.code) {
    return res.redirect(`${frontendUrl}/dashboard?calendar=error&reason=missing_code`);
  }

  try {
    const { tokens } = await googleCalendarOAuthClient.getToken(req.query.code);
    if (!tokens.refresh_token) {
      throw new Error("Google did not return a refresh token. Please reconnect and approve access.");
    }

    const ticket = await googleCalendarOAuthClient.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    }).catch(() => null);
    const googleEmail = ticket?.getPayload()?.email || null;

    await pool.execute(
      `INSERT INTO user_google_calendars (user_id, refresh_token_encrypted, google_email)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         refresh_token_encrypted = VALUES(refresh_token_encrypted),
         google_email = VALUES(google_email),
         connected_at = CURRENT_TIMESTAMP`,
      [userId, encryptToken(tokens.refresh_token), googleEmail],
    );
    return res.redirect(`${frontendUrl}/dashboard?calendar=connected`);
  } catch (error) {
    console.error("Google Calendar connection failed:", error.message);
    return res.redirect(`${frontendUrl}/dashboard?calendar=error&reason=connect_failed`);
  }
}

async function getCalendarStatus(req, res) {
  try {
    const [rows] = await pool.execute(
      "SELECT google_email FROM user_google_calendars WHERE user_id = ?",
      [req.userId],
    );
    return res.json({ connected: rows.length > 0, email: rows[0]?.google_email || null });
  } catch (error) {
    console.error("Could not get Google Calendar status:", error.message);
    return res.status(500).json({ message: "Could not load calendar connection status." });
  }
}

async function getCalendarEvents(req, res) {
  const timeMin = new Date(req.query.timeMin);
  const timeMax = new Date(req.query.timeMax);
  if (
    !req.query.timeMin || !req.query.timeMax ||
    Number.isNaN(timeMin.getTime()) || Number.isNaN(timeMax.getTime()) ||
    timeMin >= timeMax || timeMax - timeMin > 45 * 24 * 60 * 60 * 1000
  ) {
    return res.status(400).json({ message: "Choose a valid calendar date range of 45 days or less." });
  }

  try {
    const [rows] = await pool.execute(
      "SELECT refresh_token_encrypted FROM user_google_calendars WHERE user_id = ?",
      [req.userId],
    );
    if (!rows.length) return res.status(409).json({ message: "Connect Google Calendar to view events." });

    googleCalendarOAuthClient.setCredentials({ refresh_token: decryptToken(rows[0].refresh_token_encrypted) });
    const response = await googleCalendarOAuthClient.request({
      url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      params: {
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 250,
      },
    });
    const events = (response.data.items || []).map((event) => ({
      id: event.id,
      title: event.summary || "Untitled event",
      start: event.start?.dateTime || event.start?.date || null,
      end: event.end?.dateTime || event.end?.date || null,
      allDay: Boolean(event.start?.date && !event.start?.dateTime),
      location: event.location || null,
      htmlLink: event.htmlLink || null,
    }));
    return res.json({ events });
  } catch (error) {
    if (error.response?.status === 401 || error.response?.status === 403) {
      return res.status(409).json({ message: "Google Calendar access expired. Disconnect and reconnect your calendar." });
    }
    console.error("Could not load Google Calendar events:", error.message);
    return res.status(502).json({ message: "Could not load Google Calendar events." });
  }
}

async function disconnectCalendar(req, res) {
  try {
    const [rows] = await pool.execute(
      "SELECT refresh_token_encrypted FROM user_google_calendars WHERE user_id = ?",
      [req.userId],
    );
    if (rows.length) {
      try {
        await googleCalendarOAuthClient.revokeToken(decryptToken(rows[0].refresh_token_encrypted));
      } catch (error) {
        console.warn("Could not revoke Google Calendar token:", error.message);
      }
    }
    await pool.execute("DELETE FROM user_google_calendars WHERE user_id = ?", [req.userId]);
    return res.json({ message: "Google Calendar disconnected." });
  } catch (error) {
    console.error("Could not disconnect Google Calendar:", error.message);
    return res.status(500).json({ message: "Could not disconnect Google Calendar." });
  }
}

module.exports = {
  startCalendarConnect,
  finishCalendarConnect,
  getCalendarStatus,
  getCalendarEvents,
  disconnectCalendar,
};
