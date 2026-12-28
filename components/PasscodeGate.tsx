import React, { useState } from 'react';
import { signIn } from '../services/api';
import { explainError, StudioError } from '../services/errors';

interface PasscodeGateProps {
  onUnlock: () => void;
}

const PasscodeGate: React.FC<PasscodeGateProps> = ({ onUnlock }) => {
  const [passcode, setPasscode] = useState('');
  const [isVisible, setIsVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [isChecking, setIsChecking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || isChecking) return;
    setIsChecking(true);
    setMessage('');
    try {
      await signIn(passcode);
      onUnlock();
    } catch (cause) {
      const isWrong = cause instanceof StudioError && cause.code === 'passcode';
      setMessage(isWrong ? 'That passcode is not correct. Please try again.' : explainError(cause).message);
      setIsChecking(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="glass-card p-10 rounded-[2.5rem] w-full max-w-md text-center animate-blur-fade">
      <h2 className="text-2xl font-normal text-white mb-3">Team Access</h2>
      <label htmlFor="passcode" className="block text-slate-400 mb-6 text-sm">Enter the team passcode to continue.</label>
      <input
        id="passcode"
        type={isVisible ? 'text' : 'password'}
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        value={passcode}
        onChange={(e) => setPasscode(e.target.value)}
        className="w-full px-5 py-4 mb-3 bg-white/5 border border-white/10 rounded-2xl text-white text-center outline-none focus:border-secondary"
      />
      <button
        type="button"
        onClick={() => setIsVisible(!isVisible)}
        aria-controls="passcode"
        className="mb-4 text-xs text-slate-400 hover:text-white underline underline-offset-4"
      >
        {isVisible ? 'Hide passcode' : 'Show passcode'}
      </button>
      {message && <p role="alert" className="text-red-400 text-sm mb-4">{message}</p>}
      <button
        type="submit"
        disabled={isChecking || !passcode.trim()}
        className="w-full py-4 bg-secondary text-white rounded-2xl transition-all hover:brightness-110 disabled:opacity-50 uppercase tracking-widest text-xs"
      >
        {isChecking ? 'Checking...' : 'Unlock'}
      </button>
    </form>
  );
};

export default PasscodeGate;
