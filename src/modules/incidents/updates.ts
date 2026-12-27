import type { Incident } from '@/shared/types';

export const STAGES = ['outage', 'disrupted', 'degraded', 'investigating', 'identified', 'fixing', 'partial', 'monitoring', 'maintenance', 'resolved'] as const;
export type Stage = (typeof STAGES)[number];

export interface IncidentUpdate { id: string; status: Stage; message: string; createdAt: Date }
export interface AffectedService { id: string; name: string }
export type IncidentWithUpdates = Incident & { status: Stage; updates: IncidentUpdate[]; affected: AffectedService[] };

/** The timeline of status updates behind each incident. */
export class IncidentUpdates {
  constructor(private db: D1Database) {}

  add(incidentId: string, status: Stage, message: string, at = new Date(), id: string = crypto.randomUUID()): D1PreparedStatement {
    return this.db.prepare(`INSERT INTO incident_updates (incident_id, created_at, id, status, message) VALUES (?, ?, ?, ?, ?)`)
      .bind(incidentId, at.getTime(), id, status, message);
  }

  /** Marks the incident ended when resolved, and open again when a later update reopens it. */
  setEnd(incidentId: string, status: Stage, at = new Date()): D1PreparedStatement {
    return this.db.prepare('UPDATE incidents SET end_at = ? WHERE id = ?')
      .bind(status === 'resolved' ? Math.floor(at.getTime() / 1000) : null, incidentId);
  }

  /** Rewrites one update's status and text. */
  change(incidentId: string, updateId: string, status: Stage, message: string): D1PreparedStatement {
    return this.db.prepare('UPDATE incident_updates SET status = ?, message = ? WHERE id = ? AND incident_id = ?')
      .bind(status, message, updateId, incidentId);
  }

  remove(incidentId: string): D1PreparedStatement[] {
    return [
      this.db.prepare('DELETE FROM incident_updates WHERE incident_id = ?').bind(incidentId),
      this.db.prepare('DELETE FROM incident_services WHERE incident_id = ?').bind(incidentId),
    ];
  }

  /** Replaces the incident's affected services. */
  setAffected(incidentId: string, serviceIds: string[]): D1PreparedStatement[] {
    return [
      this.db.prepare('DELETE FROM incident_services WHERE incident_id = ?').bind(incidentId),
      ...[...new Set(serviceIds)].map((id) =>
        this.db.prepare('INSERT INTO incident_services (incident_id, service_id) SELECT ?, id FROM services WHERE id = ?').bind(incidentId, id)),
    ];
  }

  async run(statements: D1PreparedStatement[]) {
    await this.db.batch(statements);
  }

  /** Adds each incident's timeline and current status. Incidents from before timelines get one entry from their message. */
  async attach(incidents: Incident[]): Promise<IncidentWithUpdates[]> {
    const byId = new Map<string, IncidentUpdate[]>();
    const affected = new Map<string, AffectedService[]>();
    for (let i = 0; i < incidents.length; i += 90) {
      const ids = incidents.slice(i, i + 90).map((x) => x.id);
      if (!ids.length) break;
      const { results } = await this.db.prepare(`SELECT incident_id, created_at, id, status, message FROM incident_updates
        WHERE incident_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, id`).bind(...ids)
        .all<{ incident_id: string; created_at: number; id: string; status: Stage; message: string }>();
      for (const r of results) {
        const list = byId.get(r.incident_id) ?? [];
        list.push({ id: r.id, status: r.status, message: r.message, createdAt: new Date(r.created_at < 1e12 ? r.created_at * 1000 : r.created_at) });
        byId.set(r.incident_id, list);
      }
      const hit = await this.db.prepare(`SELECT a.incident_id, s.id, s.name FROM incident_services a JOIN services s ON s.id = a.service_id
        WHERE a.incident_id IN (${ids.map(() => '?').join(',')}) ORDER BY s.name`).bind(...ids)
        .all<{ incident_id: string; id: string; name: string }>();
      for (const r of hit.results) affected.set(r.incident_id, [...(affected.get(r.incident_id) ?? []), { id: r.id, name: r.name }]);
    }
    return incidents.map((incident) => {
      const updates = byId.get(incident.id) ?? [{
        id: incident.id, status: incident.endAt ? 'resolved' : 'investigating', message: incident.message, createdAt: incident.startAt,
      }];
      return { ...incident, status: updates[updates.length - 1].status, updates, affected: affected.get(incident.id) ?? [] };
    });
  }
}
