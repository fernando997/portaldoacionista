// A resposta de API do Bubble corta listas em 50 itens. Os endpoints pool_frota e
// pool_contratos aceitam "inicio" e devolvem 50 por vez; aqui buscamos página a página.
// Se o endpoint ainda for o antigo (ignora "inicio"), a 2ª página repete a 1ª e paramos.
const PAGINA = 50;
const MAX_PAGINAS = 100;

export async function buscarPoolPaginado(
  url: string,
  corpo: Record<string, unknown>,
  campoLista: string,
): Promise<Record<string, any> | null> {
  let resposta: Record<string, any> | null = null;
  const itens: any[] = [];
  const vistos = new Set<string>();

  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...corpo, inicio: pagina * PAGINA }),
    });
    const data = await r.json();
    if (data.status !== 'success') break;

    resposta ??= data.response;
    const lista: any[] = data.response?.[campoLista] ?? [];
    const novos = lista.filter((x) => !x?._id || !vistos.has(x._id));
    novos.forEach((x) => x?._id && vistos.add(x._id));
    itens.push(...novos);

    if (lista.length < PAGINA || novos.length === 0) break;
  }

  return resposta ? { ...resposta, [campoLista]: itens } : null;
}
