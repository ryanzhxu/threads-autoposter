document.querySelectorAll("[data-confirm]").forEach((element) => {
  element.addEventListener("click", (event) => {
    const message = element.getAttribute("data-confirm") || "Continue?";
    if (!window.confirm(message)) {
      event.preventDefault();
    }
  });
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
