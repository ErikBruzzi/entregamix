(function () {
  const $ = (id) => document.getElementById(id);
  let currentUser = null;
  let profile = null;
  let gateMode = "signin";
  let pollTimer = null;
  let availableTimer = null;

  /* ---------------- LOGIN / CADASTRO ---------------- */
  function updateGateUI() {
    $("gateTitle").textContent = gateMode === "signin" ? "Entre na sua conta de entregador" : "Cadastre-se como entregador";
    $("gateSubmit").textContent = gateMode === "signin" ? "Entrar" : "Criar conta";
    $("gateFieldName").style.display = gateMode === "signup" ? "block" : "none";
    $("gateFieldPhone").style.display = gateMode === "signup" ? "block" : "none";
    $("gateSwitchText").textContent = gateMode === "signin" ? "Ainda não tem conta de entregador?" : "Já tem uma conta?";
    if ($("gateSwitchLink")) $("gateSwitchLink").textContent = gateMode === "signin" ? "Criar conta" : "Entrar"; // o link pode não existir na página
    $("gateError").style.display = "none";
  }
  if ($("gateSwitchLink")) {
    $("gateSwitchLink").addEventListener("click", (e) => {
      e.preventDefault();
      gateMode = gateMode === "signin" ? "signup" : "signin";
      updateGateUI();
    });
  }

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("gateEmail").value.trim();
    const password = $("gatePassword").value;
    const errBox = $("gateError");
    errBox.style.display = "none";
    try {
      let user;
      let session;
      if (gateMode === "signup") {
        const name = $("gateName").value.trim();
        const phone = $("gatePhone").value.trim();
        ({ user, session } = await window.DB.signUp({ name, email, phone, password, role: "entregador" }));

        if (!session) {
          // Conta já foi criada no banco, mas o projeto exige confirmação de
          // e-mail — ainda não existe login ativo.
          $("loginForm").reset();
          gateMode = "signin";
          updateGateUI();
          alert("Conta criada! Verifique seu e-mail para confirmar antes de entrar.");
          return;
        }
      } else {
        ({ user } = await window.DB.signIn({ email, password }));
      }
      currentUser = user;
      profile = await window.DB.getProfile(currentUser.id);
      if (profile.role !== "entregador") {
        await window.DB.signOut();
        throw new Error("Esta conta não está cadastrada como entregador. Use a tela inicial do app para entrar como cliente.");
      }
      showDashboard();
    } catch (err) {
      errBox.textContent = (err && err.message) || String(err);
      errBox.style.display = "block";
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    await window.DB.signOut();
    clearInterval(pollTimer);
    clearInterval(availableTimer);
    location.reload();
  });

  /* ---------------- ABAS ---------------- */
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $("panel-" + btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "available") loadAvailable(true);
      if (btn.dataset.tab === "mine") loadMine();
      if (btn.dataset.tab === "account") loadBalance();
    });
  });

  /* ---------------- ENTREGAS DISPONÍVEIS ---------------- */
  // Atualização automática da lista de corridas: a cada AVAILABLE_REFRESH_MS (5 s) enquanto a
  // aba "Disponíveis" está aberta e a tela visível. Só essa lista é atualizada — a página não recarrega.
  const AVAILABLE_REFRESH_MS = 5000;
  let availableLoading = false; // evita pedidos sobrepostos se a internet estiver lenta
  let availableSignature = null; // "foto" da última lista desenhada: só redesenha quando algo muda

  async function loadAvailable(force) {
    if (!profile.city) {
      $("availableList").innerHTML =
        '<div class="empty-state">Defina sua cidade de atuação na aba "Conta" para começar a ver corridas disponíveis.</div>';
      availableSignature = null;
      return;
    }
    if (availableLoading) return;
    availableLoading = true;
    try {
      const list = await window.DB.getAvailableDeliveries();
      const signature = JSON.stringify(list);
      // Se nada mudou, não mexe na tela (assim o botão "Aceitar corrida" não some no meio de um toque).
      if (force || signature !== availableSignature) {
        availableSignature = signature;
        renderAvailable(list);
      }
    } catch (err) {
      // Falha momentânea (internet, etc.): mantém a lista atual e tenta de novo no próximo ciclo.
      console.warn("Não foi possível atualizar as corridas:", err);
    } finally {
      availableLoading = false;
    }
  }

  function renderAvailable(deliveries) {
    const box = $("availableList");
    if (!deliveries.length) {
      box.innerHTML = '<div class="empty-state">Nenhuma corrida disponível no momento.<br>Assim que um restaurante marcar um pedido como pronto, ele aparece aqui.</div>';
      return;
    }
    box.innerHTML = deliveries
      .map(
        (d) => `
      <div class="delivery-card" data-id="${d.id}">
        <div class="stop pickup">
          <div class="dot"></div>
          <div><div class="label">Retirar em</div>${d.restaurantName}<br><span style="color:var(--ink-soft);">${d.restaurantAddress || "Endereço não informado"}</span></div>
        </div>
        <div class="stop dropoff">
          <div class="dot"></div>
          <div><div class="label">Entregar em</div>${d.address}</div>
        </div>
        <div class="row">
          <span class="fee-tag">Você ganha: R$ ${Number(d.deliveryFee ?? 0).toFixed(2).replace(".", ",")}${d.distanceKm ? ` · ${d.distanceKm} km` : ""}</span>
          <button class="primary-btn green" style="width:auto; padding:10px 18px;" data-action="claim">Aceitar corrida</button>
        </div>
      </div>`
      )
      .join("");

    box.querySelectorAll("[data-action='claim']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const card = btn.closest(".delivery-card");
        const orderId = card.dataset.id;
        btn.disabled = true;
        btn.textContent = "Aceitando...";
        try {
          const { order } = await window.DB.claimDelivery(orderId, currentUser.id);
          alert(
            "Corrida aceita! Seu código de retirada é " +
              order.pickupCode +
              ". Mostre este código ao restaurante para pegar o pedido."
          );
          await loadAvailable();
        } catch (err) {
          // Outro entregador foi mais rápido, ou o pedido não está mais disponível.
          alert((err && err.message) || String(err));
          await loadAvailable();
        }
      });
    });
  }

  /* ---------------- MINHAS ENTREGAS ---------------- */
  async function loadMine() {
    const list = await window.DB.getMyDeliveries(currentUser.id);
    renderMine(list);
  }

  const statusLabel = { pronto: "Aguardando retirada", a_caminho: "A caminho do cliente", entregue: "Entregue" };

  function renderMine(deliveries) {
    const box = $("mineList");
    const active = deliveries.filter((d) => d.status !== "entregue");
    const done = deliveries.filter((d) => d.status === "entregue");

    if (!deliveries.length) {
      box.innerHTML = '<div class="empty-state">Você ainda não aceitou nenhuma corrida.</div>';
      return;
    }

    function card(d) {
      let action = "";
      if (d.status === "pronto") {
        action = `<button class="primary-btn green" data-action="pickup">Confirmar retirada no restaurante</button>`;
      } else if (d.status === "a_caminho") {
        action = `<button class="primary-btn" data-action="deliver">Confirmar entrega ao cliente</button>`;
      }
      return `
      <div class="delivery-card" data-id="${d.id}">
        <div class="row">
          <span class="status-badge status-${d.status}">${statusLabel[d.status] || d.status}</span>
          <span class="fee-tag">R$ ${Number(d.deliveryFee ?? 0).toFixed(2).replace(".", ",")}</span>
        </div>
        <div class="stop pickup">
          <div class="dot"></div>
          <div><div class="label">Retirar em</div>${d.restaurantName}<br><span style="color:var(--ink-soft);">${d.restaurantAddress || ""}</span></div>
        </div>
        <div class="stop dropoff">
          <div class="dot"></div>
          <div><div class="label">Entregar em</div>${d.address}</div>
        </div>
        ${d.status !== "entregue" ? `<div class="code-box">Código de retirada<strong>${d.pickupCode}</strong></div>` : ""}
        ${action}
        <button class="chat-btn" data-chat-order="${d.id}"><span class="icon-mask icon-chat"></span> Chat com o cliente</button>
      </div>`;
    }

    box.innerHTML =
      (active.length ? active.map(card).join("") : '<div class="empty-state">Nenhuma entrega em andamento.</div>') +
      (done.length
        ? `<div style="margin:18px 0 10px; font-weight:700; color:var(--ink-soft); font-size:13px;">Concluídas</div>` +
          done.map(card).join("")
        : "");

    box.querySelectorAll("[data-chat-order]").forEach((btn) => {
      btn.addEventListener("click", () =>
        openChat(btn.dataset.chatOrder, "entregador", "Chat com o cliente")
      );
    });

    box.querySelectorAll("[data-action='pickup']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.closest(".delivery-card").dataset.id;
        await window.DB.confirmPickup(id);
        loadMine();
      });
    });
    box.querySelectorAll("[data-action='deliver']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.closest(".delivery-card").dataset.id;
        if (!confirm("Confirmar que o pedido foi entregue ao cliente?")) return;
        await window.DB.confirmDelivery(id);
        loadMine();
      });
    });
  }

  /* ---------------- CHAT ---------------- */
  let chatSub = null;
  let chatOrderId = null;

  async function openChat(orderId, channel, title) {
    chatOrderId = orderId;
    $("chatTitle").textContent = title;
    $("chatOverlay").classList.add("active");
    $("chatMessages").innerHTML = '<div class="chat-empty">Carregando conversa...</div>';
    const msgs = await window.DB.getMessages(orderId, channel);
    renderChatMessages(msgs);
    if (chatSub) window.DB.unsubscribe(chatSub);
    chatSub = window.DB.subscribeToMessages(orderId, channel, (msg) => appendChatMessage(msg));
  }

  function closeChat() {
    $("chatOverlay").classList.remove("active");
    if (chatSub) window.DB.unsubscribe(chatSub);
    chatSub = null;
  }
  $("chatCloseBtn").addEventListener("click", closeChat);

  function renderChatMessages(msgs) {
    const box = $("chatMessages");
    if (!msgs.length) {
      box.innerHTML = '<div class="chat-empty">Nenhuma mensagem ainda. Diga olá!</div>';
      return;
    }
    box.innerHTML = "";
    msgs.forEach((m) => appendChatMessage(m));
  }

  function appendChatMessage(m) {
    const box = $("chatMessages");
    if (box.querySelector(".chat-empty")) box.innerHTML = "";
    const mine = m.senderRole === "entregador";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble " + (mine ? "mine" : "theirs");
    const who = mine ? "Você" : "Cliente";
    bubble.innerHTML = `<div class="who">${who}</div>${escapeHtml(m.content)}`;
    box.appendChild(bubble);
    box.scrollTop = box.scrollHeight;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  $("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("chatInput");
    const content = input.value.trim();
    if (!content) return;
    input.value = "";
    await window.DB.sendMessage(chatOrderId, "entregador", content, "entregador");
  });

  /* ---------------- SALDO E PAGAMENTOS (PIX / MERCADO PAGO) ---------------- */
  async function loadBalance() {
    // Recarrega o perfil para pegar o saldo mais recente.
    profile = await window.DB.getProfile(currentUser.id);
    $("balanceValue").textContent = "R$ " + Number(profile.balance || 0).toFixed(2).replace(".", ",");
    const pendingPayout = await window.DB.getPendingPayout("entregador", currentUser.id);
    renderPixBox(pendingPayout);
  }

  function renderPixBox(pendingPayout) {
    const box = $("pixBox");
    const hasPix = profile.pixKey && profile.pixKeyType && profile.pixOwnerDocument;

    let payoutSection = "";
    if (pendingPayout) {
      const dataFormatada = new Date(pendingPayout.created_at).toLocaleDateString("pt-BR");
      payoutSection = `
        <p class="pix-status" style="color:#2e7d32; font-weight:600; margin-top:10px;">
          Saque de R$ ${Number(pendingPayout.amount).toFixed(2).replace(".", ",")} solicitado em ${dataFormatada}.
          Estamos processando o Pix manualmente — você será avisado assim que cair na sua chave.
        </p>`;
    } else if (hasPix) {
      payoutSection = '<button class="primary-btn green" id="payoutBtn" style="margin-top:10px;">Sacar saldo</button>';
    }

    box.innerHTML = `
      <p class="pix-status">${hasPix ? "Chave PIX cadastrada. Você pode editá-la a qualquer momento." : "Cadastre sua chave PIX para poder sacar seu saldo."}</p>
      <div class="field">
        <label>Tipo de chave PIX</label>
        <select id="pixKeyType">
          <option value="CPF">CPF</option>
          <option value="CNPJ">CNPJ</option>
          <option value="EMAIL">E-mail</option>
          <option value="PHONE">Telefone</option>
          <option value="EVP">Chave aleatória</option>
        </select>
      </div>
      <div class="field">
        <label>Chave PIX</label>
        <input type="text" id="pixKey" placeholder="Sua chave PIX" value="${profile.pixKey || ""}" />
      </div>
      <div class="field">
        <label>CPF do titular da chave</label>
        <input type="text" id="pixOwnerDocument" placeholder="Só números" value="${profile.pixOwnerDocument || ""}" />
      </div>
      <button class="primary-btn" id="savePixBtn">Salvar chave PIX</button>
      ${payoutSection}
    `;
    if (profile.pixKeyType) $("pixKeyType").value = profile.pixKeyType;

    $("savePixBtn").addEventListener("click", async () => {
      const btn = $("savePixBtn");
      const pixKey = $("pixKey").value.trim();
      const pixKeyType = $("pixKeyType").value;
      const pixOwnerDocument = $("pixOwnerDocument").value.trim();
      if (!pixKey || !pixOwnerDocument) return alert("Preencha a chave PIX e o CPF do titular.");
      btn.disabled = true;
      btn.textContent = "Salvando...";
      try {
        const { profile: updated } = await window.DB.updateProfile(currentUser.id, { pixKey, pixKeyType, pixOwnerDocument });
        profile = updated;
        await loadBalance();
      } catch (err) {
        alert("Não foi possível salvar: " + ((err && err.message) || err));
      } finally {
        btn.disabled = false;
        btn.textContent = "Salvar chave PIX";
      }
    });

    if (hasPix && !pendingPayout) {
      $("payoutBtn").addEventListener("click", async () => {
        const btn = $("payoutBtn");
        const msg = $("payoutMsg");
        msg.style.display = "none";
        btn.disabled = true;
        btn.textContent = "Processando...";
        try {
          const { amount } = await window.DB.requestPayout("entregador", currentUser.id);
          alert("Solicitação de saque de R$ " + Number(amount).toFixed(2).replace(".", ",") + " enviada! Vamos transferir via Pix manualmente e você será avisado assim que for concluído.");
          await loadBalance();
        } catch (err) {
          msg.textContent = (err && err.message) || String(err);
          msg.style.display = "block";
        } finally {
          btn.disabled = false;
          btn.textContent = "Sacar saldo";
        }
      });
    }
  }

  /* ---------------- CONTA ---------------- */
  function renderAccount() {
    $("profileBox").innerHTML = `
      <div style="font-weight:700; font-size:16px;">${profile.name || "Sem nome"}</div>
      <div style="color:var(--ink-soft); font-size:14px; margin-top:4px;">${profile.email || ""}</div>
      <div style="color:var(--ink-soft); font-size:14px;">${profile.phone || "Telefone não informado"}</div>
    `;
    $("myCity").value = profile.city || "";
  }

  $("cityForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const city = $("myCity").value.trim();
    if (!city) return;
    try {
      await window.DB.updateProfile(currentUser.id, { city });
      profile.city = city;
      const msg = $("citySaveMsg");
      msg.style.display = "block";
      setTimeout(() => (msg.style.display = "none"), 2500);
      // A cidade mudou: recarrega a lista de disponíveis para refletir o filtro novo.
      if ($("panel-available").classList.contains("active")) loadAvailable();
    } catch (err) {
      alert("Não foi possível salvar: " + ((err && err.message) || err));
    }
  });

  /* ---------------- INICIALIZAÇÃO ---------------- */
  function showDashboard() {
    $("loginGate").style.display = "none";
    $("dashboardContent").style.display = "block";
    renderAccount();
    loadBalance();
    loadAvailable();
    loadMine();
    // Corridas disponíveis: atualiza sozinho a cada 5 s (só com a aba aberta e a tela visível).
    availableTimer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if ($("panel-available").classList.contains("active")) loadAvailable();
    }, AVAILABLE_REFRESH_MS);
    // Minhas entregas: continua a cada 15 s.
    pollTimer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if ($("panel-mine").classList.contains("active")) loadMine();
    }, 15000);
    // Ao voltar para o app (trocar de aba, desbloquear o celular, voltar a ter internet), atualiza na hora.
    const refreshNow = () => {
      if (document.visibilityState !== "visible") return;
      if ($("panel-available").classList.contains("active")) loadAvailable();
      if ($("panel-mine").classList.contains("active")) loadMine();
    };
    document.addEventListener("visibilitychange", refreshNow);
    window.addEventListener("online", refreshNow);
  }

  async function init() {
    updateGateUI();
    const session = await window.DB.getSession();
    if (session) {
      currentUser = session.user;
      profile = await window.DB.getProfile(currentUser.id);
      if (profile.role === "entregador") showDashboard();
    }
  }
  init();
})();
