(() => {
    const themeKey = "cep_color_theme";
    const root = document.documentElement;
    const savedTheme = localStorage.getItem(themeKey);
    const initialTheme = savedTheme === "dark" ? "dark" : "light";

    root.setAttribute("data-bs-theme", initialTheme);

    document.addEventListener("DOMContentLoaded", () => {
        const themeToggle = document.getElementById("themeToggle");

        if (!themeToggle) {
            return;
        }

        const updateToggle = (theme) => {
            themeToggle.setAttribute("aria-pressed", String(theme === "dark"));
            themeToggle.title = theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro";
        };

        updateToggle(initialTheme);

        themeToggle.addEventListener("click", () => {
            const nextTheme = root.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";

            root.setAttribute("data-bs-theme", nextTheme);
            updateToggle(nextTheme);
            localStorage.setItem(themeKey, nextTheme);
        });
    });
})();
