import React from 'react';
import { Sparkles } from 'lucide-react';

interface LoadingStateProps {
  message?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({ message = "Starting Story..." }) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full max-w-3xl mx-auto overflow-hidden rounded-3xl bg-white shadow-2xl shadow-indigo-100 ring-1 ring-gray-900/5 dark:bg-[#111827] dark:ring-gray-800 dark:shadow-none animate-fade-in relative"
    >
      {/* Skeleton Header */}
      <div className="border-b border-gray-100 bg-gray-50/50 px-8 py-6 dark:border-gray-800 dark:bg-gray-800/50" aria-hidden="true">
        <div className="flex items-center justify-between">
          <div className="h-6 w-32 rounded-lg bg-gray-200 dark:bg-gray-700 animate-pulse" />
          <div className="flex gap-2">
            <div className="h-6 w-20 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse" />
            <div className="h-6 w-10 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse" />
          </div>
        </div>
      </div>

      <div className="px-8 py-10 sm:px-12 space-y-10">
        {/* Title Skeleton */}
        <div className="flex justify-center" aria-hidden="true">
          <div className="h-10 w-3/4 rounded-xl bg-gray-200 dark:bg-gray-700 animate-pulse" />
        </div>

        {/* Paragraph Skeletons */}
        <div className="space-y-8" aria-hidden="true">
          {[1, 2, 3].map((i) => (
            <div key={i} className="space-y-4">
              <div className="h-4 w-full rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
              <div className="h-4 w-11/12 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
              <div className="h-4 w-full rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
              <div className="h-4 w-5/6 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
            </div>
          ))}
        </div>

        {/* Minimal Status Indicator (shown only until first streamed token arrives) */}
        <div className="flex items-center justify-center pt-6 gap-3 text-base font-bold text-gray-700 dark:text-gray-200">
          <Sparkles className="h-5 w-5 animate-pulse text-indigo-600 dark:text-indigo-400" />
          <span className="font-sans">{message}</span>
        </div>
      </div>
    </div>
  );
};
