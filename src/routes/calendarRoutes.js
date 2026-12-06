const express = require("express");
const requireAuth = require("../middleware/requireAuth");
const {
  startCalendarConnect,
  finishCalendarConnect,
  getCalendarStatus,
  getCalendarEvents,
  disconnectCalendar,
} = require("../controllers/calendarController");

const router = express.Router();

router.get("/google/connect", requireAuth, startCalendarConnect);
router.get("/google/callback", finishCalendarConnect);
router.get("/google/status", requireAuth, getCalendarStatus);
router.get("/google/events", requireAuth, getCalendarEvents);
router.delete("/google", requireAuth, disconnectCalendar);

module.exports = router;
