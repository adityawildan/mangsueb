import React, { useState, useCallback, useEffect, useRef } from 'react';
import { AppStatus, SubtitleSegment, TimedWord } from './types';
import { generateTranscription, JobCache, Progress } from './services/geminiService';
import { checkSession } from './services/api';
import { ErrorView, explainError, StudioError } from './services/errors';
import { Glossary, loadGlossary } from './services/glossary';
import { resyncSegments, tidySegments } from './utils/captions';
import { applyReplacements, ReplacementTerm } from './utils/replacements';
import { convertToSRT, parseSRT } from './utils/srtConverter';
import PasscodeGate from './components/PasscodeGate';
import RuleBook from './components/RuleBook';
import FileUpload from './components/FileUpload';
import TranscriptionDisplay from './components/TranscriptionDisplay';
import Loader from './components/Loader';
import LanguageSelector from './components/LanguageSelector';
import TermReplacement from './components/TermReplacement';
import { FileIcon } from './components/Icon';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import Background from './components/Background';

const MAX_FILE_BYTES = 50 * 1024 * 1024;

const App: React.FC = () => {
  const [access, setAccess] = useState<'checking' | 'locked' | 'open'>('checking');
  const [status, setStatus] = useState<AppStatus>(AppStatus.Idle);
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState<string>('Bahasa Indonesia');
  const [replacements, setReplacements] = useState<ReplacementTerm[]>([]);
  const [srtContent, setSrtContent] = useState<string>('');
  const [words, setWords] = useState<TimedWord[]>([]);
  const [error, setError] = useState<ErrorView | null>(null);
  const [notice, setNotice] = useState<string>('');
  const [progress, setProgress] = useState<Progress>({ message: '', fraction: 0 });
  const [glossary, setGlossary] = useState<Glossary | null>(null);
  const [glossaryError, setGlossaryError] = useState('');
  const [showRules, setShowRules] = useState(false);
  const jobCache = useRef<JobCache>(new Map());

  useEffect(() => {
    // The passcode screen explains any problem other than a missing session.
    checkSession().then(() => setAccess('open'), () => setAccess('locked'));
  }, []);

  /** Gets the latest team list, falling back to the last one seen. */
  const refreshGlossary = useCallback(async (): Promise<Glossary | null> => {
    try {
      const latest = await loadGlossary();
      setGlossary(latest);
      setGlossaryError('');
      return latest;
    } catch (cause) {
      setGlossaryError(explainError(cause).message);
      return null;
    }
  }, []);

  const openRules = () => {
    setShowRules(true);
    refreshGlossary();
  };

  const showError = (cause: unknown) => {
    setError(explainError(cause));
    setStatus(AppStatus.Error);
  };

  const handleFileChange = (selectedFile: File | null) => {
    if (!selectedFile) return;
    jobCache.current = new Map();
    if (!selectedFile.name.toLowerCase().endsWith('.mp3') || selectedFile.size > MAX_FILE_BYTES) {
      setFile(null);
      showError(new StudioError('invalid_file'));
      return;
    }
    setFile(selectedFile);
    setError(null);
    setStatus(AppStatus.FileSelected);
  };

  const handleGenerate = useCallback(async () => {
    if (!file) return;
    setStatus(AppStatus.Processing);
    setError(null);
    setNotice('');
    setProgress({ message: '', fraction: 0 });

    try {
      const latest = await refreshGlossary();
      const terms = (latest ?? glossary)?.terms ?? [];
      const result = await generateTranscription(file, language, terms, jobCache.current, setProgress);
      setWords(result.words);
      setSrtContent(convertToSRT(applyReplacements(result.segments, replacements)));
      setNotice(
        [
          result.partlyUnstyled && 'The AI could not polish some lines. Please check their punctuation and line breaks.',
          !latest && 'Your saved names could not be refreshed, so recent changes to them may be missing.',
        ].filter(Boolean).join(' '),
      );
      setStatus(AppStatus.Success);
    } catch (cause) {
      console.error(cause);
      if (cause instanceof StudioError && cause.code === 'passcode') {
        // The session ended. Keep the file and finished parts for after unlocking.
        setStatus(AppStatus.FileSelected);
        setAccess('locked');
        return;
      }
      showError(cause);
    }
  }, [file, language, replacements, glossary, refreshGlossary]);

  const handleResync = (segments: SubtitleSegment[]) => {
    const { segments: aligned, matched } = resyncSegments(segments, words);
    if (matched > 0) setSrtContent(convertToSRT(tidySegments(aligned)));
    const total = segments.filter((s) => s.text.trim()).length;
    setNotice(
      matched === total
        ? `Re-synced all ${total} lines to the audio.`
        : `Re-synced ${matched} of ${total} lines. The others did not match the spoken words and kept their timing.`,
    );
  };

  const handleDownload = () => {
    const segments = tidySegments(parseSRT(srtContent));
    if (segments.length === 0) {
      setNotice('There are no valid subtitles to export.');
      return;
    }
    const BOM = "\uFEFF";
    const blob = new Blob([BOM + convertToSRT(segments)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fileName = file ? file.name.split('.').slice(0, -1).join('.') : 'mang_suebtitle_output';
    a.download = `${fileName}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };
  
  const handleReset = () => {
    setFile(null);
    setSrtContent('');
    setWords([]);
    setError(null);
    setNotice('');
    jobCache.current = new Map();
    setStatus(AppStatus.Idle);
  };

  const renderMainContent = () => {
    if (access === 'checking') return null;
    if (access === 'locked') return <PasscodeGate onUnlock={() => setAccess('open')} />;
    if (showRules) {
      return <RuleBook glossary={glossary} loadError={glossaryError} onChange={setGlossary} onClose={() => setShowRules(false)} />;
    }
    switch (status) {
      case AppStatus.Processing:
        return <div className="mt-8"><Loader message={progress.message} progress={progress.fraction} /></div>;
      case AppStatus.Success:
        return (
          <TranscriptionDisplay 
            srtContent={srtContent} 
            onSrtContentChange={setSrtContent}
            onDownload={handleDownload}
            onReset={handleReset}
            onResync={handleResync}
            notice={notice}
          />
        );
      case AppStatus.Error:
        return (
          <div className="glass-card p-12 rounded-[2.5rem] text-center max-w-xl w-full mt-12 border-red-500/20">
            <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
            </div>
            <h3 className="text-2xl font-normal text-white mb-4">{error?.title}</h3>
            <p className="text-slate-400 mb-8 text-sm px-4">{error?.message}</p>
            {error?.detail && (
              <details className="text-left text-xs text-slate-500 mb-8 px-4">
                <summary className="cursor-pointer">Technical details</summary>
                <p className="mt-2 font-mono break-words">{error.detail}</p>
              </details>
            )}

            <div className="flex flex-col gap-3">
                {file && (
                  <button
                    onClick={handleGenerate}
                    className="w-full py-4 bg-secondary text-white font-normal rounded-2xl transition-all hover:brightness-110 uppercase tracking-widest text-[10px]"
                  >
                    Try Again
                  </button>
                )}
                <button 
                  onClick={handleReset} 
                  className="w-full py-4 glass-card border-white/10 text-slate-300 font-normal rounded-2xl transition-all hover:text-white uppercase tracking-widest text-[10px]"
                >
                  Discard & Start Over
                </button>
            </div>
          </div>
        );
      case AppStatus.FileSelected:
         return (
            <div className="glass-card p-10 rounded-[2.5rem] w-full max-w-2xl shadow-2xl mt-4 animate-in fade-in zoom-in-95 duration-500">
                <div className="flex items-center p-6 bg-white/5 rounded-2xl border border-white/10 mb-8">
                    <div className="w-14 h-14 bg-secondary/30 rounded-xl flex items-center justify-center mr-5">
                      <FileIcon className="w-7 h-7 text-white" />
                    </div>
                    <div className="flex-1 overflow-hidden">
                        <span className="font-normal text-lg text-white block truncate mb-1">{file?.name}</span>
                        <span className="text-[10px] font-normal text-slate-400 uppercase tracking-widest opacity-60">
                            {(file!.size / (1024 * 1024)).toFixed(2)} MB • Ready to sequence
                        </span>
                    </div>
                </div>

                <div className="space-y-8 mb-10">
                    <LanguageSelector 
                        selectedLanguage={language} 
                        onLanguageChange={setLanguage} 
                    />
                    <div className="h-px bg-gradient-to-r from-transparent via-white/5 to-transparent"></div>
                    <TermReplacement 
                        replacements={replacements}
                        onReplacementsChange={setReplacements}
                    />
                </div>

                <div className="flex flex-col sm:flex-row gap-4">
                    <button onClick={handleReset} className="flex-1 py-4 text-slate-500 font-normal hover:text-white rounded-xl transition-all text-xs uppercase tracking-widest">
                      Discard
                    </button>
                    <button onClick={handleGenerate} className="flex-[2] py-4 bg-secondary text-white font-bold rounded-xl shadow-xl shadow-secondary/10 hover:-translate-y-0.5 transition-all active:scale-95 text-xs uppercase tracking-[0.2em]">
                      Generate Sequence
                    </button>
                </div>
            </div>
         );
      default:
        return <div className="mt-8 w-full"><FileUpload onFileChange={handleFileChange} /></div>;
    }
  };

  return (
    <div className="min-h-screen relative flex flex-col">
      <Background />
      <Navbar onOpenRules={access === 'open' && !showRules ? openRules : undefined} />
      
      {status === AppStatus.Idle && !showRules && <Hero />}

      <main id="transcribe" className={`flex-1 w-full flex flex-col items-center justify-center px-4 transition-all duration-700 ${status === AppStatus.Idle && !showRules ? 'pb-12' : 'pt-24 pb-24'}`}>
        {renderMainContent()}
      </main>

      <footer className="w-full max-w-5xl mx-auto border-t border-white/5 py-12 px-8">
          <div className="flex flex-col md:flex-row justify-between items-center space-y-4 md:space-y-0 text-slate-600 text-[10px] font-normal uppercase tracking-widest">
              <div className="flex items-center space-x-3">
                <div className="w-1 h-1 rounded-full bg-secondary animate-pulse"></div>
                <p>Engine: Gemini Transcribe</p>
              </div>
              <p>Mang Sueb-title &copy; 2024. Ada untuk anda.</p>
          </div>
      </footer>
    </div>
  );
};

export default App;