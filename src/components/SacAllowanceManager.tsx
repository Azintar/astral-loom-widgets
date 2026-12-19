import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Account, Address, Contract, StrKey, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import { NETWORK_PRESETS, NetworkName, SIMULATION_SOURCE_ACCOUNT } from '../network';
import './SacAllowanceManager.css';

export interface SacSpender { address: string; label?: string }
export interface SacAllowanceManagerProps {
  tokenContractId: string;
  ownerAddress: string;
  spenders: SacSpender[];
  network?: NetworkName;
  rpcUrl?: string;
  onUpdateAllowance?: (spender: string, newAmount: bigint) => Promise<void> | void;
  className?: string;
}
function validAddress(value: string): boolean {
  return StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value);
}
export function SacAllowanceManager({ tokenContractId, ownerAddress, spenders, network = 'testnet', rpcUrl, onUpdateAllowance, className = '' }: SacAllowanceManagerProps): React.ReactElement {
  const [rows, setRows] = useState<Array<{spender: SacSpender; amount: bigint | null; error?: string}>>([]);
  const [custom, setCustom] = useState('');
  const [extraSpenders, setExtraSpenders] = useState<SacSpender[]>([]);
  const allSpenders = useMemo(() => [...spenders, ...extraSpenders], [spenders, extraSpenders]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const validToken = StrKey.isValidContract(tokenContractId);
  const validOwner = validAddress(ownerAddress);
  const preset = NETWORK_PRESETS[network];
  const load = useCallback(async () => {
    if (!validToken || !validOwner) { setRows([]); return; }
    const controller = new AbortController();
    const server = new rpc.Server(rpcUrl ?? preset.rpcUrl);
    const unique = Array.from(new Map(allSpenders.filter(s => validAddress(s.address)).map(s => [s.address, s])).values());
    const results = await Promise.all(unique.map(async spender => {
      try {
        const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE_ACCOUNT, '0'), { fee: '100', networkPassphrase: preset.networkPassphrase })
          .addOperation(new Contract(tokenContractId).call('allowance', new Address(ownerAddress).toScVal(), new Address(spender.address).toScVal()))
          .setTimeout(30).build();
        const sim = await server.simulateTransaction(tx);
        if (controller.signal.aborted) return null;
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) throw new Error(rpc.Api.isSimulationError(sim) ? sim.error : 'Allowance query failed');
        const raw = scValToNative(sim.result.retval);
        return { spender, amount: BigInt(String(raw)) };
      } catch (cause) { return { spender, amount: null, error: cause instanceof Error ? cause.message : 'Unable to load allowance' }; }
    }));
    if (!controller.signal.aborted) setRows(results.filter((r): r is NonNullable<typeof r> => r !== null));
    return () => controller.abort();
  }, [validToken, validOwner, tokenContractId, ownerAddress, allSpenders, rpcUrl, preset.networkPassphrase, preset.rpcUrl, refresh]);
  useEffect(() => { void load(); }, [load]);
  const addCustom = () => {
    const address = custom.trim();
    if (!validAddress(address)) { setError('Enter a valid Stellar account or contract StrKey.'); return; }
    if (allSpenders.some(s => s.address === address)) { setError('This spender is already listed.'); return; }
    setError(null); setExtraSpenders(prev => [...prev, { address }]); setCustom('');
  };
  const update = async (address: string, amount: bigint) => {
    if (!onUpdateAllowance || busy) return;
    if (amount < 0n) { setError('Allowance cannot be negative.'); return; }
    if (!window.confirm(amount === 0n ? 'Revoke this spender allowance?' : `Set allowance to ${amount.toString()} base units?`)) return;
    setBusy(address); setError(null);
    try { await onUpdateAllowance(address, amount); setRefresh(v => v + 1); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Allowance update failed.'); }
    finally { setBusy(null); }
  };
  if (!validToken || !validOwner) return <div className={`loom-sac-allowances ${className}`.trim()} role="alert">Invalid token contract ID or owner address.</div>;
  return <section className={`loom-sac-allowances ${className}`.trim()}>
    <h3>Token spenders &amp; allowances</h3>
    <form className="loom-sac-add" onSubmit={e => { e.preventDefault(); addCustom(); }}>
      <label>Custom spender address<input value={custom} onChange={e => setCustom(e.target.value)} placeholder="G… or C…" /></label>
      <button type="submit">Add spender</button>
      <button type="button" onClick={() => setRefresh(v => v + 1)}>Refresh</button>
    </form>
    {error && <p role="alert" className="loom-sac-error">{error}</p>}
    {rows.length === 0 ? <p>No spenders configured.</p> : <ul className="loom-sac-list">{rows.map(({spender,amount,error:rowError}) => <li key={spender.address}>
      <div><strong>{spender.label ?? spender.address}</strong><small>{spender.label ? spender.address : ''}</small>
        <span>{amount === null ? rowError ?? 'Loading…' : amount.toString()}</span></div>
      {amount !== null && <div className="loom-sac-actions">
        <button type="button" disabled={!onUpdateAllowance || busy !== null || amount === 0n} onClick={() => void update(spender.address, 0n)}>Revoke</button>
        <button type="button" disabled={!onUpdateAllowance || busy !== null} onClick={() => { const raw = window.prompt('New allowance in base units', amount.toString()); if (raw !== null && /^\d+$/.test(raw)) void update(spender.address, BigInt(raw)); else if (raw !== null) setError('Enter a non-negative whole number.'); }}>{busy === spender.address ? 'Updating…' : 'Edit'}</button>
      </div>}
    </li>)}</ul>}
    <p className="loom-sac-note">Amounts are displayed in token base units. Supply onUpdateAllowance to enable wallet-backed updates.</p>
  </section>;
}
