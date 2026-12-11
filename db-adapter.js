/*
  CAMADA DE ACESSO A DADOS (DATA ACCESS LAYER)
  ---------------------------------------------
  Única parte do app que sabe que existe um banco chamado Supabase.
  Para trocar de banco no futuro, reescreva este arquivo mantendo os
  mesmos nomes de função e formatos de retorno.

  Contrato da interface window.DB (todas as funções são assíncronas):
    Conta / sessão:
    - signUp({ name, email, phone, password, role, city, termsAccepted }) -> { user, session }
      termsAccepted precisa ser true (checkbox de "li e concordo com os
      Termos de Uso" marcada em index.html) — sem isso a função rejeita
      antes mesmo de chamar o Supabase. Quando aceito, grava
      terms_accepted_at/terms_version no perfil (não pode ser reescrito
      depois pelo próprio usuário).
      session vem null se o projeto exigir confirmação de e-mail — nesse caso
      NÃO faça nenhuma chamada autenticada em seguida (getProfile, etc.), pois
      ainda não existe login ativo. Mostre uma mensagem de sucesso e volte
      para a tela de login.
    - signIn({ email, password })                      -> { user }
    - signOut()                                        -> void
    - getSession()                                     -> { user } | null
    - onAuthChange(callback)                           -> void
    - getProfile(userId)                               -> { name, email, phone, address, role }
    - updateProfile(userId, data)                      -> { profile }

    Cliente:
    - getRestaurants()                                 -> [{ id, name, category, etaMinutes, openingTime, closingTime, openDays }]
      Não inclui nenhuma taxa de entrega estimada de propósito — o cliente
      só vê o valor real, calculado por endereço, no checkout (veja
      calculateDeliveryFee). Evita mostrar um "a partir de" que não é o
      preço que a pessoa vai pagar de fato.
      openingTime/closingTime são "HH:MM" ou null (null nos dois = sempre
      aberto). openDays é um array de números (0=Domingo..6=Sábado) ou
      null (null = todos os dias). Usados pelo app.js pra mostrar
      Aberto/Fechado e bloquear pedido fora do horário/dia — mas a
      checagem que realmente vale é a da createMpPayment no servidor,
      isso aqui é só pra UX.
    - calculateDeliveryFee(restaurantId, address)      -> { distanceKm, durationMin, fee }  (usa a Edge Function + LocationIQ; a taxa é sempre a da plataforma, igual pra qualquer restaurante — só a distância muda o valor)
    - getMenu(restaurantId)                            -> [{ id, name, description, price, imageUrl }]
    - createOrder({ restaurantId, items, address, foodSubtotal, deliveryFee, deliveryDistanceKm, total }) -> { order }
      (usado só no modo demo agora — no modo real, o pedido é criado dentro da createMpPayment)
    - createMpPayment({ restaurantId, items, address, deliveryCity, foodSubtotal, deliveryFee, deliveryDistanceKm, total, formData })
      -> { orderId, status, qrCode, qrCodeBase64 }
      Cria o pedido (pendente de pagamento) e processa a cobrança no
      Mercado Pago. formData vem do Payment Brick (cartão ou Pix) coletado
      no navegador. Se status vier "pending" com qrCode preenchido, é um
      pagamento Pix — mostre o QR code e espere a confirmação (webhook).
      No modo demo, status sempre vem "approved" na hora.
    - getOrders(userId)                                -> [{ id, restaurantName, status, total, foodSubtotal, deliveryFee, createdAt, items, courierId }]

    Restaurante (dono):
    - getMyRestaurant(ownerId)                         -> { id, name, category, address, etaMinutes, deliveryBaseFee, deliveryPricePerKm, active, balance, pixKey, pixKeyType, pixOwnerDocument, openingTime, closingTime, openDays }
      deliveryBaseFee/deliveryPricePerKm aqui são só informativos (vêm de
      platform_settings) — o restaurante não pode alterá-los.
      openingTime/closingTime são "HH:MM" ou null/null (sempre aberto). Se
      closingTime < openingTime, o horário cruza a meia-noite. openDays é
      array de 0(Dom)-6(Sáb) ou null (todos os dias); só é considerado
      quando openingTime/closingTime também estão definidos.
    - updateMyRestaurant(restaurantId, data)           -> { restaurant }  (data pode incluir name, category, address, city, etaMinutes, active, pixKey, pixKeyType, pixOwnerDocument, imageUrl, openingTime, closingTime, openDays — NÃO aceita mais deliveryBaseFee/deliveryPricePerKm, a taxa de entrega é definida pela plataforma)
    - getMyMenu(restaurantId)                          -> [{ id, name, description, price, available, imageUrl }]
    - createMenuItem(restaurantId, data)               -> { item }  (data pode incluir imageUrl)
    - updateMenuItem(itemId, data)                     -> { item }
    - deleteMenuItem(itemId)                           -> void
    - getMenuCategories(restaurantId)                  -> [{ id, name, position }]  (repartições do cardápio, em ordem)
    - createMenuCategory(restaurantId, name)           -> { category }
    - renameMenuCategory(categoryId, name)             -> { category }
    - moveMenuCategory(restaurantId, categoryId, dir)  -> void   (dir: -1 sobe, +1 desce)
    - deleteMenuCategory(categoryId)                   -> void   (os pratos ficam sem repartição)
    - uploadMenuImage(restaurantId, file)              -> url (string) — envie o resultado como imageUrl
    - getRestaurantOrders(restaurantId)                -> [{ id, status, total, createdAt, address, courierId, pickupCode, items }]
    - updateOrderStatus(orderId, status)               -> void

    Entregador:
    - getAvailableDeliveries()                         -> [{ id, restaurantName, restaurantAddress, address, total, createdAt }]
    - getMyDeliveries(courierId)                       -> [{ id, restaurantName, restaurantAddress, address, total, status, pickupCode, createdAt }]
    - claimDelivery(orderId, courierId)                -> { order }  (lança erro se outro entregador já pegou)
    - confirmPickup(orderId)                           -> void  (status -> a_caminho)
    - confirmDelivery(orderId)                         -> void  (status -> entregue; credita o saldo dele com o valor da entrega)

    Pagamento e saldo (usado por restaurante e entregador):
    - getProfile(userId) já traz balance, pixKey, pixKeyType, pixOwnerDocument para o entregador
    - updateProfile(userId, { pixKey, pixKeyType, pixOwnerDocument }) -> cadastra/edita a chave PIX do entregador
    - requestPayout(type, id)                          -> { amount, requested: true }
      type é 'restaurante' (id = restaurantId) ou 'entregador' (id = userId).
      A API de transferência automática (Mercado Pago Payouts) exige
      liberação especial que a conta ainda não tem, então isso só registra
      uma solicitação de saque (tabela payouts, status "solicitado") — o
      saldo NÃO é zerado aqui. O Pix é feito manualmente, fora do app, e só
      quando isso acontecer o saldo deve ser abatido (hoje isso é feito à
      mão no Supabase; dá pra automatizar com uma tela de admin depois).
      Lança erro se não houver chave PIX, saldo disponível, ou se já
      existir uma solicitação pendente.
    - getPendingPayout(type, id)                       -> null | { id, amount, created_at }
      Verifica se já existe uma solicitação de saque aguardando pagamento.

    Comprovante de pedido:
    - getReceipt(orderId)                              -> null | { restaurantName, items, foodSubtotal, deliveryFee, total, paymentMethod, address, paidAt }
      Só existe (e só é acessível) até 30 dias depois do pagamento — depois
      disso o Supabase apaga o registro sozinho.

    Admin (só funciona pra conta com profiles.is_admin = true):
    - getAdminData()                                   -> { items, history }
    - getPlatformSettings()                            -> { commissionPercent, commissionFixed, deliveryBaseFee, deliveryPricePerKm, updatedAt }  (só admin)
    - updatePlatformSettings(settings)                 -> mesmos campos, já salvos (só admin)
      items:   [{ type, id, name, balance, pixKey, pixKeyType, pixOwnerDocument, pendingPayout }]
               Lista todo mundo (restaurantes e entregadores) com saldo e chave PIX.
      history: [{ id, type, recipientId, name, amount, status, createdAt }]
               Últimos pagamentos marcados como pagos ("concluido") ou
               desfeitos ("estornado"), mais recente primeiro.
    - settlePayout(type, id)                           -> { amount }
      Marca o saldo atual dessa pessoa como pago (zera o saldo e registra
      em payouts como "concluido") — usado depois de fazer o Pix manual.
    - undoPayout(payoutId)                             -> { amount }
      Desfaz um pagamento marcado como pago por engano: devolve o valor
      pro saldo da pessoa e marca o registro como "estornado".

    Chat (usado pelos três papéis, um pedido pode ter até 2 conversas):
    - getMessages(orderId, channel)                    -> [{ id, senderId, senderRole, content, createdAt }]
      channel é 'restaurante' (cliente↔restaurante) ou 'entregador' (cliente↔entregador)
    - sendMessage(orderId, channel, content, senderRole) -> { message }
    - subscribeToMessages(orderId, channel, onMessage) -> subscription (guarde para poder cancelar)
    - unsubscribe(subscription)                        -> void
*/

(function () {
  // Versão atual dos Termos de Uso (termos.html). Sobe esse número sempre
  // que o texto dos termos mudar de forma relevante — fica registrado no
  // perfil de cada usuário qual versão ele aceitou (profiles.terms_version).
  window.TERMS_VERSION = "1.0";

  const config = window.APP_CONFIG || {};
  const isConfigured =
    config.SUPABASE_URL &&
    !config.SUPABASE_URL.includes("COLE_A_URL") &&
    config.SUPABASE_ANON_KEY &&
    !config.SUPABASE_ANON_KEY.includes("COLE_SUA_CHAVE");

  function showDemoBanner() {
    document.addEventListener("DOMContentLoaded", () => {
      const banner = document.createElement("div");
      banner.textContent =
        "Modo demonstração: dados temporários, sem conexão com o Supabase. Configure config.js para ativar o banco de dados real.";
      banner.style.cssText =
        "position:fixed;bottom:0;left:0;right:0;z-index:9999;background:#171717;color:#fff;font:600 12px/1.4 Inter,sans-serif;text-align:center;padding:8px 12px;";
      document.body.appendChild(banner);
    });
  }

  function genCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  /* ---------------------------------------------------------------------
     ADAPTADOR SUPABASE
  --------------------------------------------------------------------- */
  function buildSupabaseAdapter() {
    const client = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);

    // Converte os nomes de coluna do PIX (snake_case) para o formato usado
    // no resto do app (camelCase), mantendo os demais campos como vieram.
    function mapPixFields(row) {
      return {
        ...row,
        pixKey: row.pix_key,
        pixKeyType: row.pix_key_type,
        pixOwnerDocument: row.pix_owner_document,
      };
    }

    return {
      /* ---------- CONTA / SESSÃO ---------- */
      async signUp({ name, email, phone, password, role, city, termsAccepted }) {
        if (!termsAccepted) {
          throw new Error("É preciso concordar com os Termos de Uso para criar a conta.");
        }
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: {
            data: {
              name,
              phone,
              role: role || "cliente",
              city: city || null,
              terms_accepted_at: new Date().toISOString(),
              terms_version: window.TERMS_VERSION,
            },
          },
        });
        if (error) throw error;
        // Se data.session vier vazio, o Supabase está exigindo confirmação de
        // e-mail: a conta já foi criada, mas ainda não existe login ativo.
        return { user: data.user, session: data.session };
      },

      async signIn({ email, password }) {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return { user: data.user };
      },

      async signOut() {
        await client.auth.signOut();
      },

      async getSession() {
        const { data } = await client.auth.getSession();
        return data.session ? { user: data.session.user, accessToken: data.session.access_token } : null;
      },

      onAuthChange(callback) {
        client.auth.onAuthStateChange((_event, session) => {
          callback(session ? session.user : null);
        });
      },

      async getProfile(userId) {
        const { data, error } = await client
          .from("profiles")
          .select("name, email, phone, address, role, city, balance, pix_key, pix_key_type, pix_owner_document")
          .eq("id", userId)
          .maybeSingle();
        if (error) throw error;
        if (data) return mapPixFields(data);

        // Login sem perfil correspondente (ex.: criado antes do gatilho automático).
        const { data: authData } = await client.auth.getUser();
        const email = authData && authData.user ? authData.user.email : "";
        const { data: created, error: createError } = await client
          .from("profiles")
          .insert({ id: userId, name: "", email, phone: "", address: "", role: "cliente" })
          .select()
          .single();
        if (createError) throw createError;
        return mapPixFields(created);
      },

      async updateProfile(userId, updates) {
        const payload = { ...updates };
        if (payload.pixKey !== undefined) {
          payload.pix_key = payload.pixKey;
          delete payload.pixKey;
        }
        if (payload.pixKeyType !== undefined) {
          payload.pix_key_type = payload.pixKeyType;
          delete payload.pixKeyType;
        }
        if (payload.pixOwnerDocument !== undefined) {
          payload.pix_owner_document = payload.pixOwnerDocument;
          delete payload.pixOwnerDocument;
        }
        const { data, error } = await client
          .from("profiles")
          .update(payload)
          .eq("id", userId)
          .select()
          .single();
        if (error) throw error;
        return { profile: mapPixFields(data) };
      },

      /* ---------- CLIENTE ---------- */
      async getRestaurants() {
        // Não devolve mais nenhuma "taxa a partir de": o cliente só vê o
        // valor real do frete (calculado por endereço) no checkout, depois
        // de informar onde a entrega será feita — veja calculateDeliveryFee.
        const { data, error } = await client
          .from("restaurants")
          .select("id, name, category, city, eta_minutes, image_url, opening_time, closing_time, open_days")
          .eq("active", true);
        if (error) throw error;
        return (data || []).map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          city: r.city,
          etaMinutes: r.eta_minutes,
          imageUrl: r.image_url,
          openingTime: r.opening_time,
          closingTime: r.closing_time,
          openDays: r.open_days,
        }));
      },

      async calculateDeliveryFee(restaurantId, address, city) {
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/calculate-delivery-fee", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + config.SUPABASE_ANON_KEY,
          },
          body: JSON.stringify({ restaurantId, address, city }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível calcular a taxa de entrega.");
        return data; // { distanceKm, durationMin, fee }
      },

      async getMenu(restaurantId) {
        const { data, error } = await client
          .from("menu_items")
          .select("id, name, description, price, image_url, category_id")
          .eq("restaurant_id", restaurantId)
          .eq("available", true);
        if (error) throw error;
        return (data || []).map((it) => ({
          id: it.id,
          name: it.name,
          description: it.description,
          price: it.price,
          imageUrl: it.image_url,
          categoryId: it.category_id,
        }));
      },

      async getMenuCategories(restaurantId) {
        const { data, error } = await client
          .from("menu_categories")
          .select("id, name, position")
          .eq("restaurant_id", restaurantId)
          .order("position", { ascending: true })
          .order("created_at", { ascending: true });
        if (error) throw error;
        return data || [];
      },

      async createOrder({ restaurantId, items, address, deliveryCity, foodSubtotal, deliveryFee, deliveryDistanceKm, total }) {
        const session = await this.getSession();
        const userId = session ? session.user.id : null;
        const { data, error } = await client
          .from("orders")
          .insert({
            user_id: userId,
            restaurant_id: restaurantId,
            address,
            delivery_city: deliveryCity,
            food_subtotal: foodSubtotal,
            delivery_fee: deliveryFee,
            delivery_distance_km: deliveryDistanceKm,
            total,
            status: "recebido",
          })
          .select()
          .single();
        if (error) throw error;

        const orderItems = items.map((it) => ({
          order_id: data.id,
          menu_item_id: it.id,
          name: it.name,
          price: it.price,
          quantity: it.quantity,
        }));
        const { error: itemsError } = await client.from("order_items").insert(orderItems);
        if (itemsError) throw itemsError;

        return { order: data };
      },

      async createMpPayment({ restaurantId, items, address, deliveryCity, foodSubtotal, deliveryFee, deliveryDistanceKm, total, formData }) {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/create-mp-payment", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({
            restaurantId,
            items,
            address,
            deliveryCity,
            foodSubtotal,
            deliveryFee,
            deliveryDistanceKm,
            total,
            formData,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível processar o pagamento.");
        return data; // { orderId, status, qrCode, qrCodeBase64 }
      },

      async requestPayout(type, id) {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/request-mp-payout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ type, id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível processar o saque.");
        return data; // { amount, requested: true }
      },

      // Verifica se já existe uma solicitação de saque aguardando pagamento
      // manual, pra não deixar a pessoa pedir de novo e pra mostrar o status
      // certo na tela.
      async getPendingPayout(type, id) {
        const { data, error } = await client
          .from("payouts")
          .select("id, amount, created_at")
          .eq("recipient_type", type)
          .eq("recipient_id", id)
          .eq("status", "solicitado")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data; // null, ou { id, amount, created_at }
      },

      async getReceipt(orderId) {
        const res = await fetch(
          config.SUPABASE_URL + "/functions/v1/get-receipt?order_id=" + encodeURIComponent(orderId),
          { headers: { apikey: config.SUPABASE_ANON_KEY, Authorization: "Bearer " + config.SUPABASE_ANON_KEY } }
        );
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 404) return null;
          throw new Error(data.error || "Não foi possível carregar o comprovante.");
        }
        const r = data.receipt;
        return {
          restaurantName: r.restaurant_name,
          items: r.items,
          foodSubtotal: r.food_subtotal,
          deliveryFee: r.delivery_fee,
          total: r.total,
          paymentMethod: r.payment_method,
          address: r.address,
          paidAt: r.paid_at,
        };
      },

      async getAdminData() {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/admin-data", {
          headers: { apikey: config.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível carregar os dados.");
        return {
          items: data.items.map((it) => ({
            type: it.type,
            id: it.id,
            name: it.name,
            balance: it.balance,
            pixKey: it.pixKey,
            pixKeyType: it.pixKeyType,
            pixOwnerDocument: it.pixOwnerDocument,
            pendingPayout: it.pendingPayout
              ? { amount: it.pendingPayout.amount, createdAt: it.pendingPayout.createdAt }
              : null,
          })),
          history: (data.history || []).map((h) => ({
            id: h.id,
            type: h.type,
            recipientId: h.recipientId,
            name: h.name,
            amount: h.amount,
            status: h.status,
            createdAt: h.createdAt,
          })),
        };
      },

      // Taxas da plataforma (comissão e frete). Só funciona para conta admin; a função valida os limites.
      async getPlatformSettings() {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/admin-settings", {
          headers: { apikey: config.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível carregar as taxas.");
        return data.settings;
      },

      async updatePlatformSettings(settings) {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/admin-settings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify(settings),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível salvar as taxas.");
        return data.settings;
      },

      async settlePayout(type, id) {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/admin-settle-payout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ type, id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível marcar como pago.");
        return data; // { amount }
      },

      async undoPayout(payoutId) {
        const session = await this.getSession();
        const token = session ? session.accessToken : config.SUPABASE_ANON_KEY;
        const res = await fetch(config.SUPABASE_URL + "/functions/v1/admin-undo-payout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: config.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ payoutId }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Não foi possível desfazer esse pagamento.");
        return data; // { amount }
      },

      async getOrders(userId) {
        const { data, error } = await client
          .from("orders")
          .select(
            "id, status, payment_status, total, food_subtotal, delivery_fee, created_at, courier_id, restaurants(name), order_items(name, price, quantity)"
          )
          .eq("user_id", userId)
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data || []).map((o) => ({
          id: o.id,
          restaurantName: o.restaurants ? o.restaurants.name : "Restaurante",
          status: o.status,
          paymentStatus: o.payment_status,
          total: o.total,
          foodSubtotal: o.food_subtotal,
          deliveryFee: o.delivery_fee,
          createdAt: o.created_at,
          items: o.order_items || [],
          courierId: o.courier_id,
        }));
      },

      /* ---------- RESTAURANTE (DONO) ---------- */
      async getMyRestaurant(ownerId) {
        const [{ data, error }, { data: settings, error: settingsError }] = await Promise.all([
          client
            .from("restaurants")
            .select("id, name, category, address, city, eta_minutes, active, balance, pix_key, pix_key_type, pix_owner_document, image_url, opening_time, closing_time, open_days")
            .eq("owner_id", ownerId)
            .maybeSingle(),
          client.from("platform_settings").select("delivery_base_fee, delivery_price_per_km").eq("id", true).single(),
        ]);
        if (error) throw error;
        if (!data) return null;
        if (settingsError) throw settingsError;
        return {
          id: data.id,
          name: data.name,
          category: data.category,
          address: data.address,
          city: data.city,
          etaMinutes: data.eta_minutes,
          // Somente informativo: a taxa de entrega é definida pela
          // plataforma, não pelo restaurante — não faz parte do que
          // updateMyRestaurant aceita alterar.
          deliveryBaseFee: Number(settings?.delivery_base_fee ?? 5),
          deliveryPricePerKm: Number(settings?.delivery_price_per_km ?? 1.5),
          active: data.active,
          balance: data.balance,
          pixKey: data.pix_key,
          pixKeyType: data.pix_key_type,
          pixOwnerDocument: data.pix_owner_document,
          imageUrl: data.image_url,
          // "HH:MM" (o banco devolve "HH:MM:SS", cortamos os segundos para
          // casar com <input type="time">). NULL/NULL = sempre aberto.
          openingTime: data.opening_time ? data.opening_time.slice(0, 5) : null,
          closingTime: data.closing_time ? data.closing_time.slice(0, 5) : null,
          // Dias da semana em que funciona (0=Domingo..6=Sábado). NULL = todos.
          openDays: data.open_days,
        };
      },

      async updateMyRestaurant(restaurantId, updates) {
        const payload = {};
        if (updates.name !== undefined) payload.name = updates.name;
        if (updates.category !== undefined) payload.category = updates.category;
        if (updates.address !== undefined) {
          payload.address = updates.address;
          // Endereço mudou: limpa as coordenadas guardadas para forçar uma
          // nova geocodificação na próxima vez que alguém calcular o frete.
          payload.lat = null;
          payload.lng = null;
        }
        if (updates.city !== undefined) {
          payload.city = updates.city;
          // Cidade também afeta a geocodificação — limpa por segurança.
          payload.lat = null;
          payload.lng = null;
        }
        if (updates.etaMinutes !== undefined) payload.eta_minutes = updates.etaMinutes;
        // deliveryBaseFee/deliveryPricePerKm não são mais aceitos aqui de
        // propósito: a taxa de entrega é definida pela plataforma (tabela
        // platform_settings), não por cada restaurante.
        if (updates.openingTime !== undefined) payload.opening_time = updates.openingTime || null;
        if (updates.closingTime !== undefined) payload.closing_time = updates.closingTime || null;
        if (updates.openDays !== undefined) payload.open_days = updates.openDays || null;
        if (updates.active !== undefined) payload.active = updates.active;
        if (updates.pixKey !== undefined) payload.pix_key = updates.pixKey;
        if (updates.pixKeyType !== undefined) payload.pix_key_type = updates.pixKeyType;
        if (updates.pixOwnerDocument !== undefined) payload.pix_owner_document = updates.pixOwnerDocument;
        if (updates.imageUrl !== undefined) payload.image_url = updates.imageUrl;
        const { data, error } = await client
          .from("restaurants")
          .update(payload)
          .eq("id", restaurantId)
          .select()
          .single();
        if (error) throw error;
        return { restaurant: data };
      },

      async getMyMenu(restaurantId) {
        const { data, error } = await client
          .from("menu_items")
          .select("id, name, description, price, available, image_url, category_id")
          .eq("restaurant_id", restaurantId)
          .order("created_at", { ascending: true });
        if (error) throw error;
        return (data || []).map((it) => ({
          id: it.id,
          name: it.name,
          description: it.description,
          price: it.price,
          available: it.available,
          imageUrl: it.image_url,
          categoryId: it.category_id,
        }));
      },

      async createMenuItem(restaurantId, item) {
        const { data, error } = await client
          .from("menu_items")
          .insert({
            restaurant_id: restaurantId,
            name: item.name,
            description: item.description || "",
            price: item.price,
            available: item.available !== false,
            image_url: item.imageUrl || null,
            category_id: item.categoryId || null,
          })
          .select()
          .single();
        if (error) throw error;
        return { item: { ...data, imageUrl: data.image_url, categoryId: data.category_id } };
      },

      async updateMenuItem(itemId, updates) {
        const payload = { ...updates };
        if (payload.imageUrl !== undefined) {
          payload.image_url = payload.imageUrl;
          delete payload.imageUrl;
        }
        if (payload.categoryId !== undefined) {
          payload.category_id = payload.categoryId || null;
          delete payload.categoryId;
        }
        const { data, error } = await client
          .from("menu_items")
          .update(payload)
          .eq("id", itemId)
          .select()
          .single();
        if (error) throw error;
        return { item: { ...data, imageUrl: data.image_url, categoryId: data.category_id } };
      },

      async deleteMenuItem(itemId) {
        const { error } = await client.from("menu_items").delete().eq("id", itemId);
        if (error) throw error;
      },

      async createMenuCategory(restaurantId, name) {
        const clean = String(name || "").trim();
        if (!clean) throw new Error("Digite o nome da repartição.");
        const { data: last } = await client
          .from("menu_categories")
          .select("position")
          .eq("restaurant_id", restaurantId)
          .order("position", { ascending: false })
          .limit(1);
        const position = last && last.length ? last[0].position + 1 : 0;
        const { data, error } = await client
          .from("menu_categories")
          .insert({ restaurant_id: restaurantId, name: clean, position })
          .select()
          .single();
        if (error) {
          if (error.code === "23505") throw new Error("Você já tem uma repartição com esse nome.");
          throw error;
        }
        return { category: data };
      },

      async renameMenuCategory(categoryId, name) {
        const clean = String(name || "").trim();
        if (!clean) throw new Error("Digite o nome da repartição.");
        const { data, error } = await client
          .from("menu_categories")
          .update({ name: clean })
          .eq("id", categoryId)
          .select()
          .single();
        if (error) {
          if (error.code === "23505") throw new Error("Você já tem uma repartição com esse nome.");
          throw error;
        }
        return { category: data };
      },

      // Sobe (-1) ou desce (+1) uma repartição: reescreve a posição de todas, em sequência.
      async moveMenuCategory(restaurantId, categoryId, dir) {
        const list = await this.getMenuCategories(restaurantId);
        const i = list.findIndex((c) => c.id === categoryId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        for (let k = 0; k < list.length; k++) {
          const { error } = await client.from("menu_categories").update({ position: k }).eq("id", list[k].id);
          if (error) throw error;
        }
      },

      async deleteMenuCategory(categoryId) {
        const { error } = await client.from("menu_categories").delete().eq("id", categoryId);
        if (error) throw error;
      },

      async requestUploadToken(restaurantId) {
        const { data, error } = await client
          .from("upload_tokens")
          .insert({ restaurant_id: restaurantId })
          .select()
          .single();
        if (error) throw error;
        return data.token;
      },

      async uploadMenuImage(restaurantId, file) {
        // Pede um código de permissão de uso único antes de enviar (veja o
        // comentário no supabase-schema.sql sobre por que isso é necessário
        // neste projeto). Essa etapa passa pela checagem normal de dono do
        // restaurante, que funciona corretamente.
        const token = await this.requestUploadToken(restaurantId);
        const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
        const path = token + "/" + Date.now() + "." + ext;
        const { error } = await client.storage.from("menu-images").upload(path, file, {
          upsert: false,
          cacheControl: "3600",
        });
        if (error) throw error;
        const { data } = client.storage.from("menu-images").getPublicUrl(path);
        return data.publicUrl;
      },

      async getRestaurantOrders(restaurantId) {
        const { data, error } = await client
          .from("orders")
          .select("id, status, total, food_subtotal, delivery_fee, created_at, address, courier_id, pickup_code, order_items(name, price, quantity)")
          .eq("restaurant_id", restaurantId)
          .eq("payment_status", "pago")
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data || []).map((o) => ({
          id: o.id,
          status: o.status,
          total: o.total,
          foodSubtotal: o.food_subtotal,
          deliveryFee: o.delivery_fee,
          createdAt: o.created_at,
          address: o.address,
          courierId: o.courier_id,
          pickupCode: o.pickup_code,
          items: o.order_items || [],
        }));
      },

      async updateOrderStatus(orderId, status) {
        const { error } = await client.from("orders").update({ status }).eq("id", orderId);
        if (error) throw error;
      },

      /* ---------- ENTREGADOR ---------- */
      async getAvailableDeliveries() {
        const { data, error } = await client
          .from("orders")
          .select("id, total, delivery_fee, delivery_distance_km, created_at, address, restaurants(name, address)")
          .eq("status", "pronto")
          .is("courier_id", null)
          .order("created_at", { ascending: true });
        if (error) throw error;
        return (data || []).map((o) => ({
          id: o.id,
          total: o.total,
          deliveryFee: o.delivery_fee,
          distanceKm: o.delivery_distance_km,
          createdAt: o.created_at,
          address: o.address,
          restaurantName: o.restaurants ? o.restaurants.name : "Restaurante",
          restaurantAddress: o.restaurants ? o.restaurants.address : "",
        }));
      },

      async getMyDeliveries(courierId) {
        const { data, error } = await client
          .from("orders")
          .select("id, total, delivery_fee, delivery_distance_km, created_at, address, status, pickup_code, restaurants(name, address)")
          .eq("courier_id", courierId)
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data || []).map((o) => ({
          id: o.id,
          total: o.total,
          deliveryFee: o.delivery_fee,
          distanceKm: o.delivery_distance_km,
          createdAt: o.created_at,
          address: o.address,
          status: o.status,
          pickupCode: o.pickup_code,
          restaurantName: o.restaurants ? o.restaurants.name : "Restaurante",
          restaurantAddress: o.restaurants ? o.restaurants.address : "",
        }));
      },

      async claimDelivery(orderId, courierId) {
        const code = genCode();
        const { data, error } = await client
          .from("orders")
          .update({ courier_id: courierId, pickup_code: code })
          .eq("id", orderId)
          .is("courier_id", null)
          .select();
        if (error) throw error;
        if (!data || data.length === 0) {
          throw new Error("Este pedido já foi aceito por outro entregador.");
        }
        return { order: { id: data[0].id, pickupCode: data[0].pickup_code } };
      },

      async confirmPickup(orderId) {
        const { error } = await client.from("orders").update({ status: "a_caminho" }).eq("id", orderId);
        if (error) throw error;
      },

      async confirmDelivery(orderId) {
        const { error } = await client.rpc("complete_delivery", { p_order_id: orderId });
        if (error) throw error;
      },

      /* ---------- CHAT ---------- */
      async getMessages(orderId, channel) {
        const { data, error } = await client
          .from("messages")
          .select("id, sender_id, sender_role, content, created_at")
          .eq("order_id", orderId)
          .eq("channel", channel)
          .order("created_at", { ascending: true });
        if (error) throw error;
        return (data || []).map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          senderRole: m.sender_role,
          content: m.content,
          createdAt: m.created_at,
        }));
      },

      async sendMessage(orderId, channel, content, senderRole) {
        const session = await this.getSession();
        const senderId = session ? session.user.id : null;
        const { data, error } = await client
          .from("messages")
          .insert({ order_id: orderId, channel, sender_id: senderId, sender_role: senderRole, content })
          .select()
          .single();
        if (error) throw error;
        return {
          message: {
            id: data.id,
            senderId: data.sender_id,
            senderRole: data.sender_role,
            content: data.content,
            createdAt: data.created_at,
          },
        };
      },

      subscribeToMessages(orderId, channel, onMessage) {
        const sub = client
          .channel("messages-" + orderId + "-" + channel)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "messages", filter: "order_id=eq." + orderId },
            (payload) => {
              if (payload.new.channel !== channel) return;
              onMessage({
                id: payload.new.id,
                senderId: payload.new.sender_id,
                senderRole: payload.new.sender_role,
                content: payload.new.content,
                createdAt: payload.new.created_at,
              });
            }
          )
          .subscribe();
        return sub;
      },

      unsubscribe(sub) {
        if (sub) client.removeChannel(sub);
      },
    };
  }

  /* ---------------------------------------------------------------------
     ADAPTADOR DEMO (memória local, sem persistência)
  --------------------------------------------------------------------- */
  function buildDemoAdapter() {
    // Taxa de entrega da PLATAFORMA — igual pra todo restaurante, imitando
    // o modo real (platform_settings), onde o restaurante não define esse
    // valor.
    const PLATFORM_DELIVERY_BASE_FEE = 5;
    const PLATFORM_DELIVERY_PRICE_PER_KM = 1.5;
    const demoRestaurants = [
      { id: "r1", ownerId: null, name: "Sabor da Vila", category: "Brasileira", address: "Rua das Flores, 120", etaMinutes: 35, active: true },
      { id: "r2", ownerId: null, name: "Pizzaria Bella", category: "Pizzas", address: "Av. Central, 500", etaMinutes: 40, active: true },
    ];
    const demoMenus = {
      r1: [
        { id: "m1", restaurantId: "r1", name: "Feijoada completa", description: "Arroz, couve e farofa", price: 32.9, available: true },
        { id: "m2", restaurantId: "r1", name: "Frango grelhado", description: "Com legumes salteados", price: 24.5, available: true },
      ],
      r2: [
        { id: "m3", restaurantId: "r2", name: "Pizza Margherita", description: "Molho, muçarela e manjericão", price: 44.0, available: true },
      ],
    };
    const demoCategories = {};
    const demoSettings = { commissionPercent: 7, commissionFixed: 0, deliveryBaseFee: 5, deliveryPricePerKm: 1.5, updatedAt: null };
    let currentUser = null;
    let profile = null;
    const orders = [];
    const authListeners = [];
    const messages = {};
    const messageListeners = {};
    const demoPendingPayouts = {}; // chave "tipo:id" -> { amount, createdAt }
    const demoPayoutHistory = []; // [{ id, type, recipientId, name, amount, status, createdAt }]
    let idCounter = 1;

    function findOrder(id) {
      return orders.find((o) => o.id === id);
    }

    return {
      async signUp({ name, email, phone, role, termsAccepted }) {
        if (!termsAccepted) {
          throw new Error("É preciso concordar com os Termos de Uso para criar a conta.");
        }
        currentUser = { id: "demo-user", email };
        profile = {
          name,
          email,
          phone,
          address: "",
          role: role || "cliente",
          termsAcceptedAt: new Date().toISOString(),
          termsVersion: window.TERMS_VERSION,
        };
        if (profile.role === "restaurante") {
          demoRestaurants.push({
            id: "r-demo",
            ownerId: currentUser.id,
            name: name || "Meu restaurante",
            category: "Geral",
            address: "",
            etaMinutes: 30,
            active: true,
          });
          demoMenus["r-demo"] = [];
        }
        authListeners.forEach((cb) => cb(currentUser));
        return { user: currentUser, session: { user: currentUser } };
      },
      async signIn({ email }) {
        currentUser = { id: "demo-user", email };
        profile = profile || { name: "Usuário Demo", email, phone: "", address: "", role: "cliente" };
        authListeners.forEach((cb) => cb(currentUser));
        return { user: currentUser };
      },
      async signOut() {
        currentUser = null;
        authListeners.forEach((cb) => cb(null));
      },
      async getSession() {
        return currentUser ? { user: currentUser } : null;
      },
      onAuthChange(cb) {
        authListeners.push(cb);
      },
      async getProfile() {
        return profile || { name: "", email: "", phone: "", address: "", role: "cliente", city: null };
      },
      async updateProfile(_userId, updates) {
        profile = { ...profile, ...updates };
        return { profile };
      },

      async getRestaurants() {
        return demoRestaurants.filter((r) => r.active);
      },
      async calculateDeliveryFee(_restaurantId, address, _city) {
        // Sem Google Maps no modo demo: gera uma distância plausível a
        // partir do texto do endereço, só para simular a experiência. A
        // taxa usada é sempre a da plataforma, igual no modo real.
        const distanceKm = Math.round(((address.length % 12) + 1.5) * 10) / 10;
        const fee = Math.round((PLATFORM_DELIVERY_BASE_FEE + PLATFORM_DELIVERY_PRICE_PER_KM * distanceKm) * 100) / 100;
        return { distanceKm, durationMin: Math.round(distanceKm * 3), fee };
      },
      async getMenu(restaurantId) {
        return (demoMenus[restaurantId] || []).filter((m) => m.available);
      },
      async createOrder({ restaurantId, items, address, deliveryCity, foodSubtotal, deliveryFee, deliveryDistanceKm, total }) {
        const restaurant = demoRestaurants.find((r) => r.id === restaurantId);
        const order = {
          id: "o" + idCounter++,
          userId: currentUser ? currentUser.id : null,
          restaurantId,
          restaurantName: restaurant ? restaurant.name : "Restaurante",
          restaurantAddress: restaurant ? restaurant.address : "",
          status: "recebido",
          total,
          foodSubtotal,
          deliveryFee,
          deliveryDistanceKm,
          deliveryCity,
          createdAt: new Date().toISOString(),
          items,
          address,
          courierId: null,
          pickupCode: null,
        };
        orders.unshift(order);
        return { order };
      },
      async createMpPayment(orderData) {
        // Sem Mercado Pago de verdade no modo demo: cria o pedido direto,
        // como se o pagamento já tivesse sido aprovado na hora, e credita o
        // saldo do restaurante do mesmo jeito que o webhook faria de verdade.
        const { order } = await this.createOrder(orderData);
        order.status = "recebido";
        order.paymentStatus = "pago";
        const r = demoRestaurants.find((r) => r.id === orderData.restaurantId);
        if (r) {
          const commissionPercent = 7; // só no modo demonstração; no app real vale o valor da tabela platform_settings
          const commission = (orderData.foodSubtotal || 0) * (commissionPercent / 100);
          r.balance = (r.balance || 0) + Math.max(0, (orderData.foodSubtotal || 0) - commission);
        }
        return { orderId: order.id, status: "approved" };
      },
      async requestPayout(type, id) {
        const key = type + ":" + id;
        if (demoPendingPayouts[key]) throw new Error("Você já tem uma solicitação de saque pendente. Aguarde o pagamento.");
        if (type === "restaurante") {
          const r = demoRestaurants.find((r) => r.id === id);
          if (!r) throw new Error("Restaurante não encontrado.");
          if (!r.pixKey) throw new Error("Cadastre sua chave PIX antes de sacar.");
          const amount = Number(r.balance || 0);
          if (amount <= 0) throw new Error("Você não tem saldo disponível para sacar.");
          demoPendingPayouts[key] = { amount, createdAt: new Date().toISOString() };
          return { amount, requested: true };
        } else {
          if (!profile || !profile.pixKey) throw new Error("Cadastre sua chave PIX antes de sacar.");
          const amount = Number((profile && profile.balance) || 0);
          if (amount <= 0) throw new Error("Você não tem saldo disponível para sacar.");
          demoPendingPayouts[key] = { amount, createdAt: new Date().toISOString() };
          return { amount, requested: true };
        }
      },

      async getPendingPayout(type, id) {
        return demoPendingPayouts[type + ":" + id] || null;
      },

      async getReceipt(_orderId) {
        return null; // sem comprovantes persistidos no modo demonstração
      },

      async getPlatformSettings() {
        return { ...demoSettings };
      },
      async updatePlatformSettings(settings) {
        Object.assign(demoSettings, settings, { updatedAt: new Date().toISOString() });
        return { ...demoSettings };
      },

      async getAdminData() {
        return {
          items: [
            ...demoRestaurants.map((r) => ({
              type: "restaurante",
              id: r.id,
              name: r.name,
              balance: Number(r.balance || 0),
              pixKey: r.pixKey || null,
              pixKeyType: r.pixKeyType || null,
              pixOwnerDocument: r.pixOwnerDocument || null,
              pendingPayout: demoPendingPayouts["restaurante:" + r.id] || null,
            })),
          ],
          history: [...demoPayoutHistory].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
        };
      },

      async settlePayout(type, id) {
        let amount, name;
        if (type === "restaurante") {
          const r = demoRestaurants.find((r) => r.id === id);
          if (!r || !r.balance) throw new Error("Essa conta não tem saldo disponível.");
          amount = Number(r.balance);
          name = r.name;
          r.balance = 0;
        } else {
          if (!profile || !profile.balance) throw new Error("Essa conta não tem saldo disponível.");
          amount = Number(profile.balance);
          name = profile.name || profile.email;
          profile.balance = 0;
        }
        delete demoPendingPayouts[type + ":" + id];
        demoPayoutHistory.push({
          id: "payout-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          type,
          recipientId: id,
          name,
          amount,
          status: "concluido",
          createdAt: new Date().toISOString(),
        });
        return { amount };
      },

      async undoPayout(payoutId) {
        const entry = demoPayoutHistory.find((h) => h.id === payoutId);
        if (!entry || entry.status !== "concluido") throw new Error("Esse pagamento já não está marcado como pago.");
        if (entry.type === "restaurante") {
          const r = demoRestaurants.find((r) => r.id === entry.recipientId);
          if (r) r.balance = Number(r.balance || 0) + entry.amount;
        } else if (profile && profile.id === entry.recipientId) {
          profile.balance = Number(profile.balance || 0) + entry.amount;
        }
        entry.status = "estornado";
        return { amount: entry.amount };
      },

      async getOrders(userId) {
        return orders.filter((o) => o.userId === userId);
      },

      async getMyRestaurant(ownerId) {
        return demoRestaurants.find((r) => r.ownerId === ownerId) || null;
      },
      async updateMyRestaurant(restaurantId, updates) {
        const r = demoRestaurants.find((r) => r.id === restaurantId);
        Object.assign(r, updates);
        return { restaurant: r };
      },
      async getMyMenu(restaurantId) {
        return demoMenus[restaurantId] || [];
      },
      async getMenuCategories(restaurantId) {
        return (demoCategories[restaurantId] || []).slice().sort((a, b) => a.position - b.position);
      },
      async createMenuCategory(restaurantId, name) {
        const clean = String(name || "").trim();
        if (!clean) throw new Error("Digite o nome da repartição.");
        const list = (demoCategories[restaurantId] = demoCategories[restaurantId] || []);
        if (list.some((c) => c.name.toLowerCase() === clean.toLowerCase())) throw new Error("Você já tem uma repartição com esse nome.");
        const category = { id: "c" + idCounter++, name: clean, position: list.length };
        list.push(category);
        return { category };
      },
      async renameMenuCategory(categoryId, name) {
        const clean = String(name || "").trim();
        if (!clean) throw new Error("Digite o nome da repartição.");
        for (const key in demoCategories) {
          const c = demoCategories[key].find((x) => x.id === categoryId);
          if (c) {
            if (demoCategories[key].some((x) => x !== c && x.name.toLowerCase() === clean.toLowerCase())) throw new Error("Você já tem uma repartição com esse nome.");
            c.name = clean;
            return { category: c };
          }
        }
      },
      async moveMenuCategory(restaurantId, categoryId, dir) {
        const list = (demoCategories[restaurantId] || []).slice().sort((a, b) => a.position - b.position);
        const i = list.findIndex((c) => c.id === categoryId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        list.forEach((c, k) => (c.position = k));
      },
      async deleteMenuCategory(categoryId) {
        for (const key in demoCategories) {
          demoCategories[key] = demoCategories[key].filter((c) => c.id !== categoryId);
        }
        for (const key in demoMenus) demoMenus[key].forEach((m) => { if (m.categoryId === categoryId) m.categoryId = null; });
      },
      async createMenuItem(restaurantId, item) {
        const newItem = { id: "m" + idCounter++, restaurantId, available: true, ...item };
        demoMenus[restaurantId] = demoMenus[restaurantId] || [];
        demoMenus[restaurantId].push(newItem);
        return { item: newItem };
      },
      async updateMenuItem(itemId, updates) {
        for (const key in demoMenus) {
          const item = demoMenus[key].find((m) => m.id === itemId);
          if (item) {
            Object.assign(item, updates);
            return { item };
          }
        }
      },
      async deleteMenuItem(itemId) {
        for (const key in demoMenus) {
          demoMenus[key] = demoMenus[key].filter((m) => m.id !== itemId);
        }
      },
      async uploadMenuImage(_restaurantId, file) {
        // Sem Storage real no modo demo: converte a imagem para uso local nesta aba.
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
          reader.readAsDataURL(file);
        });
      },
      async getRestaurantOrders(restaurantId) {
        return orders.filter((o) => o.restaurantId === restaurantId);
      },
      async updateOrderStatus(orderId, status) {
        const o = findOrder(orderId);
        if (o) o.status = status;
      },

      async getAvailableDeliveries() {
        return orders.filter((o) => o.status === "pronto" && !o.courierId);
      },
      async getMyDeliveries(courierId) {
        return orders.filter((o) => o.courierId === courierId);
      },
      async claimDelivery(orderId, courierId) {
        const o = findOrder(orderId);
        if (!o || o.courierId) throw new Error("Este pedido já foi aceito por outro entregador.");
        o.courierId = courierId;
        o.pickupCode = genCode();
        o.status = "pronto";
        return { order: { id: o.id, pickupCode: o.pickupCode } };
      },
      async confirmPickup(orderId) {
        const o = findOrder(orderId);
        if (o) o.status = "a_caminho";
      },
      async confirmDelivery(orderId) {
        const o = findOrder(orderId);
        if (o && o.status !== "entregue") {
          o.status = "entregue";
          if (profile) profile.balance = (profile.balance || 0) + Number(o.deliveryFee || 0);
        }
      },

      /* ---------- CHAT (simulado, só nesta aba) ---------- */
      async getMessages(orderId, channel) {
        const key = orderId + ":" + channel;
        return messages[key] || [];
      },
      async sendMessage(orderId, channel, content, senderRole) {
        const key = orderId + ":" + channel;
        const msg = {
          id: "msg" + idCounter++,
          senderId: currentUser ? currentUser.id : null,
          senderRole,
          content,
          createdAt: new Date().toISOString(),
        };
        messages[key] = messages[key] || [];
        messages[key].push(msg);
        (messageListeners[key] || []).forEach((cb) => cb(msg));
        return { message: msg };
      },
      subscribeToMessages(orderId, channel, onMessage) {
        const key = orderId + ":" + channel;
        messageListeners[key] = messageListeners[key] || [];
        messageListeners[key].push(onMessage);
        return { key, onMessage };
      },
      unsubscribe(sub) {
        if (!sub) return;
        const list = messageListeners[sub.key];
        if (list) messageListeners[sub.key] = list.filter((cb) => cb !== sub.onMessage);
      },
    };
  }

  if (isConfigured && window.supabase) {
    window.DB = buildSupabaseAdapter();
    window.DB_MODE = "supabase";
  } else {
    window.DB = buildDemoAdapter();
    window.DB_MODE = "demo";
    showDemoBanner();
  }
})();
