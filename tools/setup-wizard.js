/* ============================================================
   Campaign Master — Setup Wizard
   First-run, multi-step guided setup (replaces the old
   onboarding popup). Walks the GM through: welcome/docs,
   Campaign Journal, Party Configuration, Calendar integration,
   and Dynamic Journal integration. The Journal/Party steps
   hand off to the existing full config dialogs; Calendar/DJ
   are inline toggles.

   Re-show gating reuses onboardingVersion/suppressOnboarding
   (see sandbox-campaign-manager.js): Finish (or the "don't
   show again" box) writes suppressOnboarding=true, whose
   onChange cascades to onboardingVersion.
   ============================================================ */

import { MODULE_ID } from "./map-manager.js";
import { escHtml } from "./utils.js";
import { CampaignConfigApp, PartyConfigApp, toggleCampaignOverview } from "./campaign-overview.js";

const WIKI_URL = "https://wiki.dragonsdrinkfree.com/en/modules/sandbox-campaign-manager";
const STEP_COUNT = 6;

/** Create the Campaign Journal if one isn't configured yet; returns its name (or null). Used as the Finish safety net. */
export async function ensureCampaignJournal() {
  const existingId = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  if (existingId) return null;
  return _createAndAssignJournal("Campaign Journal");
}

/** Create a journal with the given name and set it as the campaign journal. */
async function _createAndAssignJournal(name) {
  const doc = await JournalEntry.create({ name: name?.trim() || "Campaign Journal" });
  if (!doc) return null;
  await game.settings.set(MODULE_ID, "campaignJournalId", doc.id);
  return doc.name;
}

/** Prompt the GM for a campaign-journal name. Resolves to the trimmed name, or null on cancel. */
function _promptJournalName() {
  return foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app"],
    window: { title: _L("CreateJournal") },
    position: { width: 360 },
    content: `<div class="cm-wiz-namerow">
      <label class="cm-wiz-namelabel">${_L("JournalNameLabel")}</label>
      <input type="text" class="cm-wiz-nameinput" value="Campaign Journal" />
    </div>`,
    rejectClose: false,
    buttons: [
      { action: "create", icon: '<i class="fa-solid fa-plus"></i>', label: _L("CreateJournal"), default: true,
        callback: (event, button, dialog) => dialog.element.querySelector(".cm-wiz-nameinput")?.value.trim() || "Campaign Journal" },
      { action: "cancel", icon: '<i class="fa-solid fa-xmark"></i>', label: _L("Cancel"), callback: () => null },
    ],
    render: (event, dialog) => {
      const inp = dialog.element.querySelector(".cm-wiz-nameinput");
      inp?.focus();
      inp?.select();
    },
  });
}

const _L = key => game.i18n.localize(`CM.Wizard.${key}`);

/** Current campaign-journal status line for the Journal step. */
function _journalStatusHtml() {
  const id = game.settings.get(MODULE_ID, "campaignJournalId") ?? "";
  const journal = id ? game.journal.get(id) : null;
  return journal
    ? `<i class="fa-solid fa-circle-check cm-wiz-ok"></i> ${game.i18n.format("CM.Wizard.JournalConfigured", { name: escHtml(journal.name) })}`
    : `<i class="fa-solid fa-circle-xmark cm-wiz-bad"></i> ${_L("JournalMissing")}`;
}

function _buildContent() {
  const moduleTitle   = game.modules.get(MODULE_ID)?.title ?? "Sandbox Campaign Manager";
  const calendarOn    = !!game.settings.get(MODULE_ID, "calendarEnabled");
  const calendarSrc   = game.settings.get(MODULE_ID, "calendarSource") ?? "foundry";
  const djOn          = !!game.settings.get(MODULE_ID, "syncWithDynamicJournal");

  const dots = Array.from({ length: STEP_COUNT }, (_, i) =>
    `<span class="cm-wiz-dot${i === 0 ? " active" : ""}" data-step="${i}"></span>`).join("");

  const steps = [
    // 0 — Welcome / splash
    { cls: "cm-wiz-splash", html: `
      <div class="cm-wiz-splash-icon"><i class="fa-solid fa-book-sparkles"></i></div>
      <h2 class="cm-wiz-splash-title">${escHtml(moduleTitle)}</h2>
      <p class="cm-wiz-text">${_L("SplashBody")}</p>
      <button type="button" class="cm-wiz-btn cm-wiz-btn-primary" data-wiz-action="docs">
        <i class="fa-solid fa-book"></i> ${_L("Docs")}
      </button>` },
    // 1 — Campaign Journal
    { html: `
      <h3 class="cm-wiz-step-title">${_L("JournalTitle")}</h3>
      <p class="cm-wiz-text">${_L("JournalBody")}</p>
      <div class="cm-wiz-status" id="cm-wiz-journal-status">${_journalStatusHtml()}</div>
      <div class="cm-wiz-actions">
        <button type="button" class="cm-wiz-btn" data-wiz-action="create-journal"><i class="fa-solid fa-plus"></i> ${_L("CreateJournal")}</button>
        <button type="button" class="cm-wiz-btn" data-wiz-action="open-campaign-config"><i class="fa-solid fa-book-open"></i> ${_L("OpenCampaignConfig")}</button>
      </div>` },
    // 2 — Party Configuration
    { html: `
      <h3 class="cm-wiz-step-title">${_L("PartyTitle")}</h3>
      <p class="cm-wiz-text">${_L("PartyBody")}</p>
      <div class="cm-wiz-actions">
        <button type="button" class="cm-wiz-btn" data-wiz-action="open-party-config"><i class="fa-solid fa-users"></i> ${_L("OpenPartyConfig")}</button>
      </div>` },
    // 3 — Calendar Integration
    { html: `
      <h3 class="cm-wiz-step-title">${_L("CalendarTitle")}</h3>
      <p class="cm-wiz-text">${_L("CalendarBody")}</p>
      <label class="cm-wiz-toggle">
        <input type="checkbox" id="cm-wiz-calendar-enabled" ${calendarOn ? "checked" : ""} />
        <span>${_L("CalendarToggle")}</span>
      </label>
      <div class="cm-wiz-subrow" id="cm-wiz-calendar-source-row" ${calendarOn ? "" : 'style="display:none"'}>
        <span>${game.i18n.localize("CM.Settings.CalendarSourceName")}</span>
        <select id="cm-wiz-calendar-source">
          <option value="foundry" ${calendarSrc === "foundry" ? "selected" : ""}>${game.i18n.localize("CM.Settings.CalendarSourceFoundry")}</option>
          <option value="simple-calendar" ${calendarSrc === "simple-calendar" ? "selected" : ""}>${game.i18n.localize("CM.Settings.CalendarSourceSimpleCalendar")}</option>
        </select>
      </div>` },
    // 4 — Dynamic Journal Integration
    { html: `
      <h3 class="cm-wiz-step-title">${_L("DJTitle")}</h3>
      <p class="cm-wiz-text">${_L("DJBody")}</p>
      <label class="cm-wiz-toggle">
        <input type="checkbox" id="cm-wiz-dj-sync" ${djOn ? "checked" : ""} />
        <span>${_L("DJToggle")}</span>
      </label>` },
    // 5 — Finish
    { html: `
      <h3 class="cm-wiz-step-title">${_L("FinishTitle")}</h3>
      <p class="cm-wiz-text">${_L("FinishBody")}</p>
      <div class="cm-wiz-actions">
        <button type="button" class="cm-wiz-btn" data-wiz-action="open-overview"><i class="fa-solid fa-book-open"></i> ${_L("OpenOverview")}</button>
      </div>` },
  ];

  const body = steps.map((s, i) =>
    `<div class="cm-wiz-step ${s.cls ?? ""}"${i === 0 ? "" : ' style="display:none"'}>${s.html}</div>`).join("");

  return `<div class="cm-wiz">
    <div class="cm-wiz-body">${body}</div>
    <div class="cm-wiz-footer">
      <div class="cm-wiz-dots">${dots}</div>
      <label class="cm-wiz-dontshow"><input type="checkbox" class="cm-wiz-dontshow-cb" /> ${_L("DontShow")}</label>
      <div class="cm-wiz-nav">
        <button type="button" class="cm-wiz-btn cm-wiz-back" style="display:none"><i class="fa-solid fa-arrow-left"></i> ${_L("Back")}</button>
        <button type="button" class="cm-wiz-btn cm-wiz-btn-primary cm-wiz-next">${_L("Next")} <i class="fa-solid fa-arrow-right"></i></button>
      </div>
    </div>
  </div>`;
}

/** Open the multi-step setup wizard. Resolves when it closes. */
export function showSetupWizard() {
  if (!game.user.isGM) return;
  if (document.querySelector(".cm-wiz")) return;   // already open — one at a time

  let wizEl = null;

  return foundry.applications.api.DialogV2.wait({
    classes: ["cm-config-dialog-app", "cm-wiz-app"],
    window: { title: _L("Title") },
    position: { width: 560 },
    content: _buildContent(),
    rejectClose: false,
    buttons: [
      { action: "close", icon: '<i class="fa-solid fa-xmark"></i>', label: _L("Close"), callback: () => null },
    ],
    close: () => {
      // Ticking "don't show again" (then closing any way) marks setup as seen.
      if (wizEl?.querySelector(".cm-wiz-dontshow-cb")?.checked) {
        game.settings.set(MODULE_ID, "suppressOnboarding", true);
      }
    },
    render: (event, dialog) => {
      const root = dialog.element;
      wizEl = root;
      const steps = [...root.querySelectorAll(".cm-wiz-step")];
      const dots  = [...root.querySelectorAll(".cm-wiz-dot")];
      const back  = root.querySelector(".cm-wiz-back");
      const next  = root.querySelector(".cm-wiz-next");
      let current = 0;

      const showStep = (i) => {
        current = Math.max(0, Math.min(STEP_COUNT - 1, i));
        steps.forEach((s, idx) => { s.style.display = idx === current ? "" : "none"; });
        dots.forEach((d, idx) => d.classList.toggle("active", idx === current));
        back.style.display = current === 0 ? "none" : "";
        const last = current === STEP_COUNT - 1;
        next.innerHTML = last
          ? `<i class="fa-solid fa-check"></i> ${_L("Finish")}`
          : `${_L("Next")} <i class="fa-solid fa-arrow-right"></i>`;
        next.classList.toggle("cm-wiz-is-finish", last);
      };

      const finish = async () => {
        // Safety net — a journal should exist after setup even if Create wasn't clicked.
        if (!(game.settings.get(MODULE_ID, "campaignJournalId") ?? "")) await ensureCampaignJournal();
        await game.settings.set(MODULE_ID, "suppressOnboarding", true);
        dialog.close();
      };

      back.addEventListener("click", () => showStep(current - 1));
      next.addEventListener("click", () => {
        if (current === STEP_COUNT - 1) finish();
        else showStep(current + 1);
      });
      dots.forEach(d => d.addEventListener("click", () => showStep(Number(d.dataset.step))));

      // Step action buttons.
      root.addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-wiz-action]");
        if (!btn) return;
        switch (btn.dataset.wizAction) {
          case "docs":                 window.open(WIKI_URL, "_blank"); break;
          case "create-journal": {
            const name = await _promptJournalName();
            if (name) {
              await _createAndAssignJournal(name);
              const statusEl = root.querySelector("#cm-wiz-journal-status");
              if (statusEl) statusEl.innerHTML = _journalStatusHtml();
            }
            break;
          }
          case "open-campaign-config": new CampaignConfigApp().render(); break;
          case "open-party-config":    new PartyConfigApp().render(); break;
          case "open-overview":        toggleCampaignOverview(); break;
        }
      });

      // Inline setting toggles.
      const calCb  = root.querySelector("#cm-wiz-calendar-enabled");
      const calRow = root.querySelector("#cm-wiz-calendar-source-row");
      calCb?.addEventListener("change", (e) => {
        game.settings.set(MODULE_ID, "calendarEnabled", e.target.checked);
        if (calRow) calRow.style.display = e.target.checked ? "" : "none";
      });
      root.querySelector("#cm-wiz-calendar-source")?.addEventListener("change", (e) => {
        game.settings.set(MODULE_ID, "calendarSource", e.target.value);
      });
      root.querySelector("#cm-wiz-dj-sync")?.addEventListener("change", (e) => {
        game.settings.set(MODULE_ID, "syncWithDynamicJournal", e.target.checked);
      });

      showStep(0);
    },
  });
}

/** Settings-menu shim so a GM can relaunch the wizard at any time. */
export class SetupWizardApp extends FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { title: "Setup Wizard" });
  }
  render() { showSetupWizard(); return this; }
  async _updateObject() {}
  getData() { return {}; }
}
