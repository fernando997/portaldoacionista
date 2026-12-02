import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-api-key",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Autenticar via API key OU JWT
    const apiKey = req.headers.get("x-api-key");
    const expectedKey = Deno.env.get("RASTREADOR_API_KEY");

    if (apiKey) {
      if (!expectedKey || apiKey !== expectedKey) {
        return json({ error: "API key invalida" }, 401);
      }
    } else {
      const authHeader = req.headers.get("authorization") ?? "";
      const token = authHeader.replace("Bearer ", "");
      const {
        data: { user },
      } = await supabase.auth.getUser(token);
      if (!user) return json({ error: "Nao autorizado" }, 401);

      // Verificar se e usuario interno
      const { data: roles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id);
      const internalRoles = [
        "admin",
        "superadmin",
        "vendedor",
        "viewer",
        "sac",
        "suporte",
      ];
      const isInternal = (roles ?? []).some((r: any) =>
        internalRoles.includes(r.role)
      );
      if (!isInternal) return json({ error: "Acesso restrito" }, 403);
    }

    const body = await req.json();
    const { locadora_bubble_id } = body;

    if (!locadora_bubble_id) {
      return json(
        { error: "Campo 'locadora_bubble_id' e obrigatorio" },
        400
      );
    }

    // Buscar investidores pela locadora_bubble_id. Pode haver mais de um
    // (cadastro duplicado): os arquivos de todos entram na resposta, em vez de
    // a consulta falhar com "multiple rows returned".
    const { data: investidores, error: invErr } = await supabase
      .from("investidores")
      .select("id, nome")
      .eq("locadora_bubble_id", locadora_bubble_id);

    if (invErr) throw invErr;

    if (!investidores || investidores.length === 0) {
      return json({
        success: true,
        locadora_bubble_id,
        investidor_nome: null,
        total: 0,
        arquivos: [],
        message: "Nenhum investidor encontrado com essa locadora_bubble_id",
      });
    }

    const investidor_nome: string | null =
      (investidores as any[]).find((i) => i.nome)?.nome ?? null;
    const investidorIds = (investidores as any[]).map((i) => i.id);

    // Buscar arquivos de todos os investidores da locadora, mais recentes primeiro
    const { data: arquivos, error: arqErr } = await supabase
      .from("investidor_arquivos")
      .select("id, investidor_id, tipo, nome, file_url, senha_certificado, locadora_bubble_id, created_at")
      .in("investidor_id", investidorIds)
      .order("created_at", { ascending: false });

    if (arqErr) throw arqErr;

    const tipoLabels: Record<string, string> = {
      rg_cnh: "RG / CNH",
      comprovante_residencia: "Comprovante de Residencia",
      precontrato: "Pre Contrato",
      contrato: "Contrato",
      cnpj: "CNPJ",
      certificado_digital: "Certificado Digital",
      cnh: "CNH",
      procuracao: "Procuracao",
      outro: "Outro",
    };

    // Certificados enviados pelo onboarding ficam em onboarding_requests
    // (mesma lógica de vínculo usada em AdminAcionistaPage.loadOnboardingDocs)
    const onbFields =
      "id, pedido_id, certificado_digital_url, senha_certificado, created_at";
    const onbs: any[] = [];
    const seenPedidos = new Set<string>();
    const addOnb = (o: any) => {
      if (o && !seenPedidos.has(o.pedido_id)) {
        seenPedidos.add(o.pedido_id);
        onbs.push(o);
      }
    };

    const { data: pedidos } = await supabase
      .from("pedidos")
      .select("numero, created_at")
      .in("investidor_id", investidorIds);
    const pedNums = (pedidos ?? []).map(
      (p: any) =>
        `PED-${new Date(p.created_at).getFullYear()}-${String(p.numero).padStart(4, "0")}`
    );
    if (pedNums.length > 0) {
      const { data } = await supabase
        .from("onboarding_requests")
        .select(onbFields)
        .in("pedido_id", pedNums);
      (data ?? []).forEach(addOnb);
    }

    const { data: byInv } = await supabase
      .from("onboarding_requests")
      .select(onbFields)
      .in("investidor_id", investidorIds);
    (byInv ?? []).forEach(addOnb);

    if (onbs.length === 0 && investidor_nome) {
      const { data: byCliente } = await supabase
        .from("onboarding_requests")
        .select(onbFields)
        .eq("cliente", investidor_nome);
      (byCliente ?? []).forEach(addOnb);
    }

    const certificadosOnboarding = onbs
      .filter((o) => o.certificado_digital_url)
      .map((o) => ({
        id: o.id,
        tipo: "certificado_digital",
        tipo_label: "Certificado Digital",
        nome: `Certificado Digital (${o.pedido_id})`,
        file_url: o.certificado_digital_url,
        senha_certificado: o.senha_certificado ?? null,
        origem: "onboarding",
        pedido_id: o.pedido_id,
        created_at: o.created_at,
      }));

    const lista = [
      ...(arquivos ?? []).map((a: any) => ({
        id: a.id,
        tipo: a.tipo,
        tipo_label: tipoLabels[a.tipo] ?? a.tipo,
        nome: a.nome,
        file_url: a.file_url,
        // Senha só faz sentido para certificado digital
        ...(a.tipo === "certificado_digital"
          ? { senha_certificado: a.senha_certificado ?? null }
          : {}),
        origem: "arquivos",
        created_at: a.created_at,
      })),
      ...certificadosOnboarding,
    ];

    return json({
      success: true,
      locadora_bubble_id,
      investidor_nome,
      total: lista.length,
      arquivos: lista,
    });
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});
