'use client'

import { InternationalIntakeForm } from '@/components/interpol/InternationalIntakeForm'

export default function InterpolRegisterPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-bold text-white">Register an international subject</h1>
        <p className="mt-0.5 max-w-3xl text-sm text-slate-400">
          Files a foreign-origin criminal record into the national register. It lands in
          the same registry every Rwandan service reads, so the subject is findable by
          name, by passport number and on the crime map from the moment it is saved.
        </p>
      </header>
      <InternationalIntakeForm />
    </div>
  )
}
