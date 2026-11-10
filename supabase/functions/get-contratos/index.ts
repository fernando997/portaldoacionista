import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-user-token",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const userToken =
      req.headers.get("x-user-token") ||
      req.headers.get("Authorization")?.replace("Bearer ", "");
    if (!userToken) return json({ error: "Não autorizado" }, 401);

    const { data: { user }, error: authError } = await supabase.auth.getUser(userToken);
    if (authError || !user) return json({ error: "Não autorizado" }, 401);

    const { locadora } = await req.json();
    if (!locadora) return json({ error: "locadora é obrigatório" }, 400);

    // A resposta de API do Bubble corta listas em 50: pool_contratos aceita "inicio" e
    // devolve 50 por vez. Se o endpoint ainda for o antigo (ignora "inicio"), a página
    // seguinte repete a anterior e paramos.
    const PAGINA = 50;
    const contratos: any[] = [];
    const vistos = new Set<string>();
    let resposta: Record<string, unknown> = {};

    for (let pagina = 0; pagina < 100; pagina++) {
      const res = await fetch("https://modocorreapp.com.br/api/1.1/wf/pool_contratos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locadora, inicio: pagina * PAGINA }),
      });

      if (!res.ok) {
        const err = await res.text().catch(() => "");
        return json({ error: `Erro ao buscar contratos: ${res.status}`, detail: err }, 502);
      }

      const data = await res.json();
      if (pagina === 0) resposta = data?.response ?? {};
      const lista: any[] = data?.response?.contratos ?? [];
      const novos = lista.filter((c) => !c?._id || !vistos.has(c._id));
      novos.forEach((c) => c?._id && vistos.add(c._id));
      contratos.push(...novos);

      if (lista.length < PAGINA || novos.length === 0) break;
    }

    return json({ data: { ...resposta, contratos } });
  } catch (err: any) {
    return json({ error: err.message || "Erro interno" }, 500);
  }
});
