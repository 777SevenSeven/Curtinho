
document.addEventListener("DOMContentLoaded", () => {

    const fitCardText = (element) => {
        const fullText = element.dataset.fullText || element.textContent.trim();
        const characters = Array.from(fullText);

        element.dataset.fullText = fullText;
        element.textContent = fullText;
        element.removeAttribute("aria-label");
        element.removeAttribute("title");

        if (element.scrollHeight <= element.clientHeight + 1) {
            return;
        }

        let low = 0;
        let high = characters.length;

        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            element.textContent = `${characters.slice(0, middle).join("").trimEnd()}...`;

            if (element.scrollHeight <= element.clientHeight + 1) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }

        element.textContent = `${characters.slice(0, low).join("").trimEnd()}...`;
        element.setAttribute("aria-label", fullText);
        element.title = fullText;
    };

    const fitSeriesCards = () => {
        document.querySelectorAll(".series-card").forEach((card) => {
            const cardBody = card.querySelector(".card-body");
            const textElements = card.querySelectorAll(".card-title, .card-body p");

            textElements.forEach((element) => {
                element.classList.remove("series-card__text--compact");
            });
            textElements.forEach(fitCardText);

            if (cardBody.scrollHeight > cardBody.clientHeight + 1) {
                const paragraphs = [...card.querySelectorAll(".card-body p")].reverse();
                paragraphs.forEach((paragraph) => {
                    if (cardBody.scrollHeight <= cardBody.clientHeight + 1) {
                        return;
                    }

                    paragraph.classList.add("series-card__text--compact");
                    fitCardText(paragraph);
                });
            }

            if (cardBody.scrollHeight > cardBody.clientHeight + 1) {
                const title = card.querySelector(".card-title");
                if (title) {
                    title.classList.add("series-card__text--compact");
                    fitCardText(title);
                }
            }
        });
    };

    document.addEventListener("curtinho:series-card-updated", fitSeriesCards);

    let resizeFrame;
    window.addEventListener("resize", () => {
        window.cancelAnimationFrame(resizeFrame);
        resizeFrame = window.requestAnimationFrame(fitSeriesCards);
    });

    fitSeriesCards();
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(fitSeriesCards);
    }

    document.querySelectorAll(".series-card").forEach((card) => {
        const title = card.querySelector(".card-title");
        if (!title) {
            return;
        }

        const cardLink = document.createElement("a");
        const seriesTitle = title.dataset.fullText || title.textContent.trim();
        cardLink.href = `pages/serie.html?query=${encodeURIComponent(seriesTitle)}`;
        cardLink.className = "series-card-link stretched-link";
        cardLink.setAttribute("aria-label", `Ver detalhes de ${seriesTitle}`);
        card.append(cardLink);
    });

    const backToTopButton = document.getElementById("backToTop");
    const footer = document.getElementById("sobre");
    if (backToTopButton && footer) {
        const footerObserver = new IntersectionObserver(([entry]) => {
            const isFooterVisible = entry.isIntersecting;
            backToTopButton.classList.toggle("is-visible", isFooterVisible);
            backToTopButton.setAttribute("aria-hidden", String(!isFooterVisible));
        }, { threshold: 0 });

        footerObserver.observe(footer);
        backToTopButton.addEventListener("click", () => {
            const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "auto"
                : "smooth";
            window.scrollTo({ top: 0, behavior });
        });
    }

    const navbarCollapse = document.querySelector(".navbar-collapse");
    document.querySelectorAll(".navbar .dropdown-menu .dropdown-item[href^='#']").forEach((link) => {
        link.addEventListener("click", () => {
            if (
                navbarCollapse &&
                navbarCollapse.classList.contains("show") &&
                window.matchMedia("(max-width: 991.98px)").matches
            ) {
                bootstrap.Collapse.getOrCreateInstance(navbarCollapse, { toggle: false }).hide();
            }
        });
    });

    const modalElement = document.getElementById("onboardingModal");

    const onboardingModal = new bootstrap.Modal(modalElement);

    const onboardingForm = document.getElementById("onboardingForm");
    const streamingInputs = Array.from(
        document.querySelectorAll('input[name="streaming"]')
    );
    const declineInput = document.getElementById("naoInformar");

    const onboardingKey = "cep_onboarding_completed";
    const savedService = window.CurtinhoProviders.getPreferredService();
    const savedInput = streamingInputs.find((input) => input.value === savedService);
    if (savedInput) {
        savedInput.checked = true;
    }

    streamingInputs.forEach((input) => {
        input.addEventListener("change", () => {
            if (input.checked) {
                declineInput.checked = false;
            }
        });
    });

    declineInput.addEventListener("change", () => {
        if (declineInput.checked) {
            streamingInputs.forEach((input) => {
                input.checked = false;
            });
        }
    });

    // Verifica se o onboarding já foi exibido
    if (!localStorage.getItem(onboardingKey)) {
        onboardingModal.show();
    }

    // Salva as preferências
    onboardingForm.addEventListener("submit", (event) => {

        event.preventDefault();

        const selectedService = streamingInputs.find((input) => input.checked)?.value || "";
        const declined = declineInput.checked;

        const preferences = {
            service: declined ? "" : selectedService,
            declined
        };

        localStorage.setItem(
            "cep_streaming_preferences",
            JSON.stringify(preferences)
        );

        localStorage.setItem(onboardingKey, "true");

        onboardingModal.hide();
        window.dispatchEvent(new Event("curtinho:streaming-preference-changed"));
    });

    // Se o usuário fechar o modal, ele também não será exibido novamente
    modalElement.addEventListener("hide.bs.modal", () => {
        localStorage.setItem(onboardingKey, "true");
    });

});
