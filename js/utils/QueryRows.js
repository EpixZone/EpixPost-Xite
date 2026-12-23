(function() {
  const retryDelay = attempt => Math.min(2000 * Math.pow(2, attempt - 1), 15000);

  // One group of related queries. Replacing a feed load cancels its retries
  // and ignores late responses, including responses from dependent queries.
  class QueryRows {
    constructor(onError, isCurrent = () => true) {
      this.isCurrent = isCurrent;
      this.onError = onError;
      this.cancelled = false;
      this.timers = new Set();
    }

    refresh() {
      this.subscription?.refresh();
    }

    cancel() {
      if (this.cancelled) return;
      this.cancelled = true;
      this.subscription?.unsubscribe();
      this.batch?.cancel();
      for (const timer of this.timers) clearTimeout(timer);
      this.timers.clear();
      this.finish?.();
    }

    watch(query, params, onRows, {hub, related = false} = {}) {
      if (this.cancelled) return;
      this.subscription = Page.watchDbQuery(query, params, (rows, isCurrent) => {
        if (!related) return onRows(rows, isCurrent);
        // Replies, likes and subject profiles can change independently of
        // the primary rows. Keep this delivery active until all reads finish.
        this.batch?.cancel();
        return new Promise(resolve => {
          const batch = this.batch = new QueryRows(this.onError, isCurrent);
          batch.finish = resolve;
          onRows(rows, batch);
        });
      }, {
        matches: info => (!hub || info.address === hub) &&
          !!Page.merged_sites[info.address] && PostRemoval.allowed(info.address),
        distinct: !related,
        retries: 5, retryDelay, onError: this.onError
      });
    }

    run(params, cb, optionalTable, attempt) {
      if (this.cancelled || !this.isCurrent()) return;
      if (attempt == null) attempt = 0;
      Page.cmd("dbQuery", params, (rows) => {
        if (this.cancelled || !this.isCurrent()) return;
        if (Array.isArray(rows)) {
          cb(rows);
          return;
        }
        // Older schemas may lack comment likes. Other database errors must
        // keep the previous feed intact and retry instead of becoming []
        const missingTable = rows && typeof rows.error === "string"
          ? rows.error.match(/\bno such table: (\w+)(?:\s|$)/) : null;
        if (optionalTable && missingTable && missingTable[1] === optionalTable) {
          cb([]);
          return;
        }
        if (attempt < 5) {
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            this.run(params, cb, optionalTable, attempt + 1);
          }, retryDelay(attempt + 1));
          this.timers.add(timer);
        } else {
          this.cancel();
          this.onError();
        }
      });
    }
  }

  window.QueryRows = QueryRows;
})();
