import React from 'react';
import { CheckIcon, SpinnerIcon, CircleIcon } from './icons';

type StepStatus = 'pending' | 'active' | 'done';

export interface Step {
    text: string;
    status: StepStatus;
}

const icons: Record<StepStatus, React.ReactNode> = {
    pending: <CircleIcon className="w-6 h-6 text-slate-500" />,
    active: <SpinnerIcon className="w-6 h-6 text-blue-400 animate-spin" />,
    done: <CheckIcon className="w-6 h-6 text-green-400" />,
};

const textColors: Record<StepStatus, string> = {
    pending: 'text-slate-500',
    active: 'text-slate-200 font-semibold',
    done: 'text-slate-400 line-through',
};

const Loader = ({ steps, onStop }: { steps: Step[], onStop?: () => void }) => {
  return (
    <div className="flex flex-col items-center justify-center gap-4 p-6 bg-slate-800/60 rounded-xl border border-slate-700 w-full max-w-lg mx-auto">
        <h3 className="text-xl font-semibold text-slate-200 mb-2">Analysis in Progress...</h3>
        <div className="w-full space-y-3">
            {steps.map((step, index) => (
                <div key={index} className="flex items-center gap-4 transition-all duration-300">
                    <div className="flex-shrink-0 w-6 h-6">{icons[step.status]}</div>
                    <p className={`text-md ${textColors[step.status]}`}>{step.text}</p>
                </div>
            ))}
        </div>
        {onStop && (
            <button
                onClick={onStop}
                className="mt-4 px-6 py-2 bg-red-600/50 text-red-200 font-semibold rounded-md hover:bg-red-600/70 transition-colors"
                aria-label="Stop the current analysis"
            >
                Stop Analysis
            </button>
        )}
    </div>
  );
};

export default Loader;