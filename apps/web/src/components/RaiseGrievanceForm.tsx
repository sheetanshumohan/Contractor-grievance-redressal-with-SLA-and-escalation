import { useEffect, useState, type FormEvent } from 'react';
import {
  GRIEVANCE_CATEGORIES,
  apiFetch,
  type DuplicateMatch,
  type GrievanceItem,
  type PackageItem,
} from '../api/client';
import { formatIstDateTime } from '../lib/formatIst';
import { StatusBadge } from './StatusBadge';

interface RaiseGrievanceFormProps {
  onSuccess: (grievance: GrievanceItem) => void;
  onError: (message: string) => void;
}

export function RaiseGrievanceForm({ onSuccess, onError }: RaiseGrievanceFormProps) {
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [packageCode, setPackageCode] = useState('PKG-1');
  const [category, setCategory] = useState<string>(GRIEVANCE_CATEGORIES[0]);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateMatch[] | null>(null);

  useEffect(() => {
    void apiFetch<{ packages: PackageItem[] }>('/api/packages')
      .then((res) => {
        setPackages(res.packages);
        if (res.packages[0]) {
          setPackageCode(res.packages[0].code);
        }
      })
      .catch((err) => onError(err instanceof Error ? err.message : 'Failed to load packages'));
  }, [onError]);

  const submitFinal = async (linkedGrievanceId: string | null) => {
    setSubmitting(true);
    try {
      const parsedAmount = amount.trim() ? Number(amount.trim()) : null;
      if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
        onError('Amount must be a non-negative number');
        setSubmitting(false);
        return;
      }

      const created = await apiFetch<{ grievance: GrievanceItem }>('/api/grievances', {
        method: 'POST',
        body: JSON.stringify({
          packageCode,
          category,
          subject: subject.trim(),
          description: description.trim(),
          amount: parsedAmount,
          reference: reference.trim() || null,
          linkedGrievanceId,
        }),
      });

      for (const file of files) {
        const formData = new FormData();
        formData.append('visibility', 'public');
        formData.append('file', file);
        await apiFetch(`/api/grievances/${created.grievance.id}/attachments`, {
          method: 'POST',
          body: formData,
        });
      }

      setDuplicateMatches(null);
      setSubject('');
      setDescription('');
      setAmount('');
      setReference('');
      setFiles([]);
      onSuccess(created.grievance);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to submit grievance');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInitialSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (subject.trim().length < 3) {
      onError('Subject must be at least 3 characters');
      return;
    }
    if (description.trim().length < 5) {
      onError('Description must be at least 5 characters');
      return;
    }

    setSubmitting(true);
    try {
      const dupRes = await apiFetch<{ matches: DuplicateMatch[] }>(
        '/api/grievances/check-duplicates',
        {
          method: 'POST',
          body: JSON.stringify({
            packageCode,
            category,
            subject: subject.trim(),
          }),
        },
      );

      if (dupRes.matches.length > 0) {
        setDuplicateMatches(dupRes.matches);
        setSubmitting(false);
        return;
      }

      await submitFinal(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to check duplicates');
      setSubmitting(false);
    }
  };

  return (
    <section className="card">
      <h2>Raise a New Grievance</h2>
      <p className="muted">
        All deadlines are computed in IST working days. Amounts over ₹25,00,000 route directly to
        Level 2.
      </p>

      {duplicateMatches && (
        <div className="warning-panel">
          <h3>Possible Duplicate Grievances Found</h3>
          <p>
            Similar grievances were raised by your company on this package and category within the
            last 30 days:
          </p>
          <ul className="dup-list">
            {duplicateMatches.map((m) => (
              <li key={m.id} className="dup-item">
                <div>
                  <strong>{m.number}</strong> — {m.subject} <StatusBadge status={m.status} />
                  <div className="muted small">
                    Similarity: {Math.round(m.similarity * 100)}% · Raised{' '}
                    {formatIstDateTime(m.createdAt)}
                  </div>
                </div>
                <button type="button" disabled={submitting} onClick={() => void submitFinal(m.id)}>
                  Link to this instead
                </button>
              </li>
            ))}
          </ul>
          <div className="row-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={() => void submitFinal(null)}
            >
              Submit anyway (unlinked)
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={submitting}
              onClick={() => setDuplicateMatches(null)}
            >
              Edit form
            </button>
          </div>
        </div>
      )}

      <form onSubmit={(e) => void handleInitialSubmit(e)} className="form-grid">
        <label>
          <span>Package *</span>
          <select value={packageCode} onChange={(e) => setPackageCode(e.target.value)} required>
            {packages.length === 0 ? (
              <option value="PKG-1">PKG-1</option>
            ) : (
              packages.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.code} — {p.name}
                </option>
              ))
            )}
          </select>
        </label>

        <label>
          <span>Category *</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} required>
            {GRIEVANCE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </label>

        <label className="full-width">
          <span>Subject *</span>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. IPC 14 running bill unpaid for 60 days"
            required
            minLength={3}
            maxLength={200}
          />
        </label>

        <label className="full-width">
          <span>Description *</span>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Provide full details, dates, and impact..."
            required
            minLength={5}
            maxLength={5000}
          />
        </label>

        <label>
          <span>Amount Involved (INR, optional)</span>
          <input
            type="number"
            min="0"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 2650000"
          />
        </label>

        <label>
          <span>Related Reference (Bill / RFI No., optional)</span>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. IPC-14 or RFI/042"
            maxLength={120}
          />
        </label>

        <label className="full-width">
          <span>Attachments (PDF, PNG, JPEG, TXT — max 2 MB each)</span>
          <input
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.txt"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>

        <div className="full-width">
          <button type="submit" disabled={submitting}>
            {submitting ? 'Submitting...' : 'Submit Grievance'}
          </button>
        </div>
      </form>
    </section>
  );
}
