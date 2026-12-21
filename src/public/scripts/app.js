document.querySelectorAll("[data-confirm]").forEach((element) => {
  element.addEventListener("click", (event) => {
    const message = element.getAttribute("data-confirm") || "Continue?";
    if (!window.confirm(message)) {
      event.preventDefault();
    }
  });
});

// A touch device has no hover state, so the full-datetime tooltip (CSS
// :hover) never appears there - tapping toggles it instead.
document.querySelectorAll(".time-label").forEach((element) => {
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    const wasOpen = element.classList.contains("is-open");
    document.querySelectorAll(".time-label.is-open").forEach((other) => other.classList.remove("is-open"));
    if (!wasOpen) {
      element.classList.add("is-open");
    }
  });
});
document.addEventListener("click", () => {
  document.querySelectorAll(".time-label.is-open").forEach((element) => element.classList.remove("is-open"));
});

const generateForm = document.querySelector("[data-generate-form]");

if (generateForm) {
  const jsonInput = generateForm.querySelector("[data-json-input]");
  const generationFields = generateForm.querySelectorAll("[data-generation-field]");

  const updateGenerateFormMode = () => {
    const hasJson = Boolean(jsonInput && jsonInput.value.trim());
    generationFields.forEach((field) => {
      if (!(field instanceof HTMLInputElement)) {
        return;
      }

      field.required = !hasJson;
    });
  };

  if (jsonInput instanceof HTMLTextAreaElement) {
    jsonInput.addEventListener("input", updateGenerateFormMode);
    updateGenerateFormMode();
  }
}

const scheduleFilterForm = document.querySelector("#schedule-filter");

if (scheduleFilterForm) {
  const dateInput = scheduleFilterForm.querySelector('input[name="date"]');
  const monthSelect = scheduleFilterForm.querySelector('select[name="month"]');
  const clearButton = scheduleFilterForm.querySelector("#schedule-filter-clear");
  const rows = document.querySelectorAll("#schedule-filter-rows tr");
  const emptyMessage = document.querySelector("#schedule-filter-empty");

  const applyScheduleFilter = () => {
    const date = dateInput ? dateInput.value : "";
    const month = monthSelect ? monthSelect.value : "";
    let visibleCount = 0;

    rows.forEach((row) => {
      const rowDate = row.getAttribute("data-next-run-date") || "";
      const rowMonth = rowDate.slice(5, 7);
      const matches = date ? rowDate === date : month ? rowMonth === month : true;
      row.style.display = matches ? "" : "none";
      if (matches) {
        visibleCount += 1;
      }
    });

    if (emptyMessage) {
      emptyMessage.style.display = rows.length > 0 && visibleCount === 0 ? "" : "none";
    }
  };

  if (dateInput) {
    dateInput.addEventListener("input", applyScheduleFilter);
  }
  if (monthSelect) {
    monthSelect.addEventListener("change", applyScheduleFilter);
    monthSelect.value = String(new Date().getMonth() + 1).padStart(2, "0");
  }
  if (clearButton) {
    clearButton.addEventListener("click", () => {
      if (dateInput) dateInput.value = "";
      if (monthSelect) monthSelect.value = "";
      applyScheduleFilter();
    });
  }

  applyScheduleFilter();
}
