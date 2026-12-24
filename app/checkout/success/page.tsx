"use client";

import { FormEvent, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, KeyRound, LoaderCircle } from "lucide-react";

export default function CheckoutSuccessPage() {
  const [order, setOrder] = useState("");
  const [email, setEmail] = useState("");
  const [key, setKey] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setOrder(params.get("order") || params.get("order_id") || params.get("transaction") || "");
    setEmail(params.get("email") || "");
  }, []);

  const check = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!order.trim() || !email.trim() || loading) return;
    setLoading(true); setStatus("");
    try {
      const response = await fetch(`/api/payments/zyro/status?order=${encodeURIComponent(order.trim())}&email=${encodeURIComponent(email.trim())}`, { cache: "no-store" });
      const data = await response.json() as { ok?: boolean; status?: string; key?: string; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error || "Não foi possível consultar o pedido.");
      if (data.key) { setKey(data.key); setStatus("Pagamento confirmado. Sua key está pronta."); }
      else setStatus(data.status === "waiting" ? "Aguardando a confirmação do pagamento…" : "Pagamento recebido. A key está sendo preparada…");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Falha ao consultar o pedido."); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    if (order && email) { void check(); }
  }, [order, email]);

  return <main style={{minHeight:"100vh",display:"grid",placeItems:"center",padding:24,background:"#080a0b",color:"#f5f5f4"}}>
    <section style={{width:"min(520px,100%)",border:"1px solid #262b2e",borderRadius:18,padding:28,background:"#0e1113",boxShadow:"0 30px 80px rgba(0,0,0,.3)"}}>
      <div style={{display:"flex",alignItems:"center",gap:10,color:"#c2c5cc",fontSize:12,fontWeight:700}}><CheckCircle2 size={18}/> RageCore / CHECKOUT</div>
      <h1 style={{fontSize:34,letterSpacing:"-.04em",margin:"18px 0 10px"}}>Pagamento recebido.</h1>
      <p style={{color:"#8d969a",lineHeight:1.6,fontSize:13}}>Após a confirmação do pagamento, o RageCore gera sua key automaticamente. Informe o e-mail usado no checkout e o número do pedido para visualizar.</p>
      <form onSubmit={check} style={{display:"grid",gap:10,marginTop:22}}>
        <input value={order} onChange={e=>setOrder(e.target.value)} placeholder="Número do pedido / transação" style={{height:44,border:"1px solid #30363a",borderRadius:9,padding:"0 12px",background:"#090b0c",color:"white"}}/>
        <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="E-mail usado no checkout" type="email" style={{height:44,border:"1px solid #30363a",borderRadius:9,padding:"0 12px",background:"#090b0c",color:"white"}}/>
        <button type="submit" disabled={loading} style={{height:44,border:0,borderRadius:9,background:"#f2f0ea",color:"#130b08",fontWeight:800,cursor:"pointer"}}>{loading ? <LoaderCircle className="spin" size={17}/> : <>Consultar key <ArrowRight size={15}/></>}</button>
      </form>
      {status && <p style={{marginTop:14,color:"#a9b0b3",fontSize:12}}>{status}</p>}
      {key && <div style={{marginTop:18,padding:16,border:"1px solid #3a4549",borderRadius:12,background:"#090c0d"}}><small style={{display:"block",color:"#7e898d",marginBottom:8}}>SUA KEY RageCore</small><div style={{display:"flex",gap:9,alignItems:"center"}}><KeyRound size={16}/><code style={{fontSize:14,wordBreak:"break-all"}}>{key}</code></div></div>}
    </section>
  </main>;
}
