//! Comprobar muchos archivos a la vez: si existen, su tamaño y (si se pide) su hash.
//! Es lo que hace el launcher con los miles de assets y librerías al abrir o reparar el juego.

use crate::{arg, Ctx, Res};
use rayon::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use sha2::Sha256;
use std::fs::File;
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Deserialize)]
struct Item {
    path: String,
    /// "sha1" o "sha256"; sin él solo se mira si existe y su tamaño
    #[serde(default)]
    algo: Option<String>,
}

#[derive(Deserialize)]
struct Args {
    files: Vec<Item>,
}

fn digest<D: Digest>(path: &str) -> std::io::Result<String> {
    let mut f = File::open(path)?;
    let mut h = D::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Para cada archivo: {exists, size, hash?}, en el mismo orden.
pub fn run(ctx: &Ctx, args: Value) -> Res {
    let a: Args = arg(args)?;
    let total = a.files.len() as u64;
    let done = AtomicU64::new(0);
    let out: Vec<Value> = a
        .files
        .par_iter()
        .map(|it| {
            let r = match std::fs::metadata(&it.path) {
                Err(_) => json!({ "exists": false, "size": 0 }),
                Ok(m) => {
                    let hash = match it.algo.as_deref() {
                        Some("sha1") => digest::<Sha1>(&it.path).ok(),
                        Some("sha256") => digest::<Sha256>(&it.path).ok(),
                        _ => None,
                    };
                    json!({ "exists": true, "size": m.len(), "hash": hash })
                }
            };
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            ctx.progress(n, total, &it.path);
            r
        })
        .collect();
    Ok(Value::Array(out))
}

#[derive(Deserialize)]
struct FpArgs {
    files: Vec<String>,
}

/// Huella de CurseForge: MurmurHash2 de 32 bits (semilla 1) sobre los bytes del archivo
/// quitando tabuladores, saltos de línea y espacios. Igual que `cfFingerprint` en curseforge.ts.
pub fn murmur2_cf(data: &[u8]) -> u32 {
    let filtered: Vec<u8> = data.iter().copied().filter(|&b| !matches!(b, 9 | 10 | 13 | 32)).collect();
    const M: u32 = 0x5bd1_e995;
    let len = filtered.len();
    let mut h: u32 = 1 ^ (len as u32);
    let mut chunks = filtered.chunks_exact(4);
    for c in &mut chunks {
        let mut k = u32::from_le_bytes([c[0], c[1], c[2], c[3]]);
        k = k.wrapping_mul(M);
        k ^= k >> 24;
        k = k.wrapping_mul(M);
        h = h.wrapping_mul(M) ^ k;
    }
    let rest = chunks.remainder();
    if !rest.is_empty() {
        if rest.len() >= 3 {
            h ^= (rest[2] as u32) << 16;
        }
        if rest.len() >= 2 {
            h ^= (rest[1] as u32) << 8;
        }
        h ^= rest[0] as u32;
        h = h.wrapping_mul(M);
    }
    h ^= h >> 13;
    h = h.wrapping_mul(M);
    h ^= h >> 15;
    h
}

/// Huellas de CurseForge de muchos archivos a la vez; null si no se puede leer o pasa de 300 MB.
pub fn cf_fingerprints(ctx: &Ctx, args: Value) -> Res {
    let a: FpArgs = arg(args)?;
    let total = a.files.len() as u64;
    let done = AtomicU64::new(0);
    let out: Vec<Value> = a
        .files
        .par_iter()
        .map(|p| {
            let r = match std::fs::metadata(p) {
                Ok(m) if m.len() <= 300 * 1024 * 1024 => std::fs::read(p).map(|d| json!(murmur2_cf(&d))).unwrap_or(Value::Null),
                _ => Value::Null,
            };
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            ctx.progress(n, total, p);
            r
        })
        .collect();
    Ok(Value::Array(out))
}
