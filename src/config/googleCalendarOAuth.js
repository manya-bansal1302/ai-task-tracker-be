const { OAuth2Client } = require("google-auth-library");

const googleCalendarOAuthClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_CALENDAR_CALLBACK_URL,
);

module.exports = googleCalendarOAuthClient;
