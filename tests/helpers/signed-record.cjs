// Stand-in for a file-bound recordSign response. The signer is the selected
// merger identity. A hub's own account selection can be different.
module.exports = function signedRecord([record, path, hub], author, id = 21) {
  return {
    ...record, author, post_id: record.post_id ?? id, ctx: hub + "/" + path, sign: "signed",
    epix_record_proof: {
      v: 1, signer: author,
      ml_dsa_65: Buffer.alloc(1952, 1).toString("base64"),
      signature: Buffer.alloc(3309, 2).toString("base64")
    }
  };
};
