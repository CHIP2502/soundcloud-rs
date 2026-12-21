use anyhow::{bail, Result};

#[derive(Clone, Copy)]
struct BoxHeader {
    fourcc: [u8; 4],
    header_len: usize,
    start: usize,
    end: usize,
}

impl BoxHeader {
    fn payload_start(&self) -> usize {
        self.start + self.header_len
    }
}

fn next_box(data: &[u8], offset: usize, limit: usize) -> Option<BoxHeader> {
    if offset + 8 > limit || limit > data.len() {
        return None;
    }
    let sz32 = u32::from_be_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ]);
    let mut fourcc = [0u8; 4];
    fourcc.copy_from_slice(&data[offset + 4..offset + 8]);

    let (header_len, box_size) = if sz32 == 1 {
        if offset + 16 > limit {
            return None;
        }
        let sz64 = u64::from_be_bytes([
            data[offset + 8],
            data[offset + 9],
            data[offset + 10],
            data[offset + 11],
            data[offset + 12],
            data[offset + 13],
            data[offset + 14],
            data[offset + 15],
        ]) as usize;
        (16, sz64)
    } else if sz32 == 0 {
        (8, limit - offset)
    } else {
        (8, sz32 as usize)
    };

    if box_size < header_len || offset + box_size > limit {
        return None;
    }

    Some(BoxHeader {
        fourcc,
        header_len,
        start: offset,
        end: offset + box_size,
    })
}

fn find_child_box(data: &[u8], parent_payload_start: usize, parent_end: usize, target: &[u8; 4]) -> Option<BoxHeader> {
    let mut pos = parent_payload_start;
    while let Some(b) = next_box(data, pos, parent_end) {
        if &b.fourcc == target {
            return Some(b);
        }
        pos = b.end;
    }
    None
}

fn make_box(fourcc: &[u8; 4], payload: &[u8]) -> Vec<u8> {
    let total = (8 + payload.len()) as u32;
    let mut out = Vec::with_capacity(8 + payload.len());
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(fourcc);
    out.extend_from_slice(payload);
    out
}

fn make_full_box(fourcc: &[u8; 4], version: u8, flags: u32, body: &[u8]) -> Vec<u8> {
    let total = (12 + body.len()) as u32;
    let mut out = Vec::with_capacity(12 + body.len());
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(fourcc);
    let vf = ((version as u32) << 24) | (flags & 0x00FF_FFFF);
    out.extend_from_slice(&vf.to_be_bytes());
    out.extend_from_slice(body);
    out
}

/// Losslessly defragments an HLS fragmented MP4 (`ftypiso5` with `moof` + `mdat` fragments)
/// into a standard unfragmented `faststart` Apple M4A (`ftypM4A ` -> `moov` -> `mdat`) with complete
/// `stts`, `stsc`, `stsz`, and `stco` seek tables so every desktop/mobile player can scrub freely.
pub fn remux_fmp4_to_seekable_m4a(input: &[u8]) -> Result<Vec<u8>> {
    // Check if input is an fMP4 containing at least one `moof` box
    let mut has_moof = false;
    let mut moov_box: Option<BoxHeader> = None;
    let mut pos = 0usize;
    while let Some(b) = next_box(input, pos, input.len()) {
        if &b.fourcc == b"moov" {
            moov_box = Some(b);
        } else if &b.fourcc == b"moof" {
            has_moof = true;
        }
        pos = b.end;
    }

    if !has_moof {
        return Ok(input.to_vec());
    }

    let moov = moov_box.ok_or_else(|| anyhow::anyhow!("fMP4 thiếu moov initialization box"))?;

    // 1. Extract timescale from `mdhd`, verbatim `stsd`, and `trex` defaults
    let trak = find_child_box(input, moov.payload_start(), moov.end, b"trak")
        .ok_or_else(|| anyhow::anyhow!("fMP4 moov thiếu trak"))?;
    let mdia = find_child_box(input, trak.payload_start(), trak.end, b"mdia")
        .ok_or_else(|| anyhow::anyhow!("fMP4 trak thiếu mdia"))?;
    let mdhd = find_child_box(input, mdia.payload_start(), mdia.end, b"mdhd")
        .ok_or_else(|| anyhow::anyhow!("fMP4 mdia thiếu mdhd"))?;

    let mdhd_p = mdhd.payload_start();
    let timescale = if mdhd_p + 24 <= mdhd.end && input[mdhd_p] == 1 {
        u32::from_be_bytes([
            input[mdhd_p + 20],
            input[mdhd_p + 21],
            input[mdhd_p + 22],
            input[mdhd_p + 23],
        ])
    } else if mdhd_p + 16 <= mdhd.end {
        u32::from_be_bytes([
            input[mdhd_p + 12],
            input[mdhd_p + 13],
            input[mdhd_p + 14],
            input[mdhd_p + 15],
        ])
    } else {
        44100
    }
    .max(1);

    let minf = find_child_box(input, mdia.payload_start(), mdia.end, b"minf")
        .ok_or_else(|| anyhow::anyhow!("fMP4 mdia thiếu minf"))?;
    let stbl = find_child_box(input, minf.payload_start(), minf.end, b"stbl")
        .ok_or_else(|| anyhow::anyhow!("fMP4 minf thiếu stbl"))?;
    let stsd = find_child_box(input, stbl.payload_start(), stbl.end, b"stsd")
        .ok_or_else(|| anyhow::anyhow!("fMP4 stbl thiếu stsd"))?;
    let verbatim_stsd = &input[stsd.start..stsd.end];

    let mut trex_default_dur: u32 = 1024;
    let mut trex_default_size: u32 = 0;
    if let Some(mvex) = find_child_box(input, moov.payload_start(), moov.end, b"mvex") {
        if let Some(trex) = find_child_box(input, mvex.payload_start(), mvex.end, b"trex") {
            let tp = trex.payload_start();
            if tp + 20 <= trex.end {
                trex_default_dur =
                    u32::from_be_bytes([input[tp + 12], input[tp + 13], input[tp + 14], input[tp + 15]]);
                trex_default_size =
                    u32::from_be_bytes([input[tp + 16], input[tp + 17], input[tp + 18], input[tp + 19]]);
            }
        }
    }

    // 2. Walk every `moof` + `mdat` fragment and extract all raw audio frames + durations + byte sizes
    let mut sample_durations: Vec<u32> = Vec::with_capacity(16384);
    let mut sample_sizes: Vec<u32> = Vec::with_capacity(16384);
    let mut raw_audio = Vec::with_capacity(input.len());

    let mut top_pos = 0usize;
    let mut pending_moof: Option<BoxHeader> = None;

    while let Some(b) = next_box(input, top_pos, input.len()) {
        if &b.fourcc == b"moof" {
            pending_moof = Some(b);
        } else if &b.fourcc == b"mdat" {
            if let Some(moof_h) = pending_moof.take() {
                extract_fragment_samples(
                    input,
                    &moof_h,
                    &b,
                    trex_default_dur,
                    trex_default_size,
                    &mut sample_durations,
                    &mut sample_sizes,
                    &mut raw_audio,
                );
            }
        }
        top_pos = b.end;
    }

    if sample_sizes.is_empty() || raw_audio.is_empty() {
        bail!("Không trích xuất được frame âm thanh nào từ fMP4");
    }

    let total_samples = sample_sizes.len();
    let total_duration_ticks: u64 = sample_durations.iter().map(|&d| d as u64).sum();

    // 3. Build standard seek tables (`stts`, `stsc`, `stsz`, `stco`)
    // 3a. `stts` (run-length compressed sample deltas)
    let mut stts_runs: Vec<(u32, u32)> = Vec::new();
    for &dur in &sample_durations {
        let d = if dur == 0 { 1024 } else { dur };
        if let Some(last) = stts_runs.last_mut() {
            if last.1 == d {
                last.0 += 1;
                continue;
            }
        }
        stts_runs.push((1, d));
    }
    let mut stts_body = Vec::with_capacity(4 + stts_runs.len() * 8);
    stts_body.extend_from_slice(&(stts_runs.len() as u32).to_be_bytes());
    for (cnt, delta) in stts_runs {
        stts_body.extend_from_slice(&cnt.to_be_bytes());
        stts_body.extend_from_slice(&delta.to_be_bytes());
    }
    let stts_box = make_full_box(b"stts", 0, 0, &stts_body);

    // 3b. Group into chunks of 64 AAC frames per chunk for `stsc` & `stco`
    const SAMPLES_PER_CHUNK: usize = 64;
    let mut chunk_rel_offsets: Vec<u64> = Vec::new();
    let mut running_byte_offset = 0u64;
    for (idx, &sz) in sample_sizes.iter().enumerate() {
        if idx % SAMPLES_PER_CHUNK == 0 {
            chunk_rel_offsets.push(running_byte_offset);
        }
        running_byte_offset += sz as u64;
    }
    let num_chunks = chunk_rel_offsets.len();
    let remainder = total_samples % SAMPLES_PER_CHUNK;

    let mut stsc_entries: Vec<(u32, u32, u32)> = Vec::new();
    if num_chunks == 1 {
        stsc_entries.push((1, total_samples as u32, 1));
    } else if remainder == 0 {
        stsc_entries.push((1, SAMPLES_PER_CHUNK as u32, 1));
    } else {
        stsc_entries.push((1, SAMPLES_PER_CHUNK as u32, 1));
        stsc_entries.push((num_chunks as u32, remainder as u32, 1));
    }
    let mut stsc_body = Vec::with_capacity(4 + stsc_entries.len() * 12);
    stsc_body.extend_from_slice(&(stsc_entries.len() as u32).to_be_bytes());
    for (first_chunk, spc, sdi) in stsc_entries {
        stsc_body.extend_from_slice(&first_chunk.to_be_bytes());
        stsc_body.extend_from_slice(&spc.to_be_bytes());
        stsc_body.extend_from_slice(&sdi.to_be_bytes());
    }
    let stsc_box = make_full_box(b"stsc", 0, 0, &stsc_body);

    // 3c. `stsz` (per-sample byte size table)
    let mut stsz_body = Vec::with_capacity(8 + total_samples * 4);
    stsz_body.extend_from_slice(&0u32.to_be_bytes()); // variable sample sizes
    stsz_body.extend_from_slice(&(total_samples as u32).to_be_bytes());
    for &sz in &sample_sizes {
        stsz_body.extend_from_slice(&sz.to_be_bytes());
    }
    let stsz_box = make_full_box(b"stsz", 0, 0, &stsz_body);

    // 4. Build `ftyp` (`M4A `)
    let mut ftyp_payload = Vec::with_capacity(24);
    ftyp_payload.extend_from_slice(b"M4A ");
    ftyp_payload.extend_from_slice(&0u32.to_be_bytes());
    ftyp_payload.extend_from_slice(b"M4A ");
    ftyp_payload.extend_from_slice(b"mp42");
    ftyp_payload.extend_from_slice(b"isom");
    ftyp_payload.extend_from_slice(&0u32.to_be_bytes());
    let ftyp_box = make_box(b"ftyp", &ftyp_payload);

    // Helper closure to build `moov` given `mdat_payload_file_offset`
    let build_moov = |mdat_payload_offset: u64| -> Vec<u8> {
        let use_co64 = mdat_payload_offset + (raw_audio.len() as u64) > u32::MAX as u64;
        let chunk_offset_box = if use_co64 {
            let mut body = Vec::with_capacity(4 + num_chunks * 8);
            body.extend_from_slice(&(num_chunks as u32).to_be_bytes());
            for &rel in &chunk_rel_offsets {
                body.extend_from_slice(&(mdat_payload_offset + rel).to_be_bytes());
            }
            make_full_box(b"co64", 0, 0, &body)
        } else {
            let mut body = Vec::with_capacity(4 + num_chunks * 4);
            body.extend_from_slice(&(num_chunks as u32).to_be_bytes());
            for &rel in &chunk_rel_offsets {
                body.extend_from_slice(&((mdat_payload_offset + rel) as u32).to_be_bytes());
            }
            make_full_box(b"stco", 0, 0, &body)
        };

        let mut stbl_payload = Vec::with_capacity(
            verbatim_stsd.len()
                + stts_box.len()
                + stsc_box.len()
                + stsz_box.len()
                + chunk_offset_box.len(),
        );
        stbl_payload.extend_from_slice(verbatim_stsd);
        stbl_payload.extend_from_slice(&stts_box);
        stbl_payload.extend_from_slice(&stsc_box);
        stbl_payload.extend_from_slice(&stsz_box);
        stbl_payload.extend_from_slice(&chunk_offset_box);
        let stbl_box = make_box(b"stbl", &stbl_payload);

        let smhd_box = make_full_box(b"smhd", 0, 0, &[0u8; 4]);
        let url_box = make_full_box(b"url ", 0, 1, &[]);
        let mut dref_body = Vec::with_capacity(4 + url_box.len());
        dref_body.extend_from_slice(&1u32.to_be_bytes());
        dref_body.extend_from_slice(&url_box);
        let dref_box = make_full_box(b"dref", 0, 0, &dref_body);
        let dinf_box = make_box(b"dinf", &dref_box);

        let mut minf_payload = Vec::new();
        minf_payload.extend_from_slice(&smhd_box);
        minf_payload.extend_from_slice(&dinf_box);
        minf_payload.extend_from_slice(&stbl_box);
        let minf_box = make_box(b"minf", &minf_payload);

        let dur32 = total_duration_ticks.min(u32::MAX as u64) as u32;
        let mut mdhd_body = Vec::with_capacity(20);
        mdhd_body.extend_from_slice(&0u32.to_be_bytes()); // creation_time
        mdhd_body.extend_from_slice(&0u32.to_be_bytes()); // modification_time
        mdhd_body.extend_from_slice(&timescale.to_be_bytes());
        mdhd_body.extend_from_slice(&dur32.to_be_bytes());
        mdhd_body.extend_from_slice(&0x55C4u16.to_be_bytes()); // 'und'
        mdhd_body.extend_from_slice(&0u16.to_be_bytes());
        let mdhd_box = make_full_box(b"mdhd", 0, 0, &mdhd_body);

        let mut hdlr_body = Vec::with_capacity(33);
        hdlr_body.extend_from_slice(&0u32.to_be_bytes());
        hdlr_body.extend_from_slice(b"soun");
        hdlr_body.extend_from_slice(&[0u8; 12]);
        hdlr_body.extend_from_slice(b"SoundHandler\0");
        let hdlr_box = make_full_box(b"hdlr", 0, 0, &hdlr_body);

        let mut mdia_payload = Vec::new();
        mdia_payload.extend_from_slice(&mdhd_box);
        mdia_payload.extend_from_slice(&hdlr_box);
        mdia_payload.extend_from_slice(&minf_box);
        let mdia_box = make_box(b"mdia", &mdia_payload);

        let identity_matrix: [u32; 9] = [
            0x0001_0000, 0, 0,
            0, 0x0001_0000, 0,
            0, 0, 0x4000_0000,
        ];

        let mut tkhd_body = Vec::with_capacity(80);
        tkhd_body.extend_from_slice(&0u32.to_be_bytes()); // creation
        tkhd_body.extend_from_slice(&0u32.to_be_bytes()); // modification
        tkhd_body.extend_from_slice(&1u32.to_be_bytes()); // track_id = 1
        tkhd_body.extend_from_slice(&0u32.to_be_bytes()); // reserved
        tkhd_body.extend_from_slice(&dur32.to_be_bytes());
        tkhd_body.extend_from_slice(&[0u8; 8]); // reserved
        tkhd_body.extend_from_slice(&0u16.to_be_bytes()); // layer
        tkhd_body.extend_from_slice(&0u16.to_be_bytes()); // alternate_group
        tkhd_body.extend_from_slice(&0x0100u16.to_be_bytes()); // volume 1.0
        tkhd_body.extend_from_slice(&0u16.to_be_bytes()); // reserved
        for &m in &identity_matrix {
            tkhd_body.extend_from_slice(&m.to_be_bytes());
        }
        tkhd_body.extend_from_slice(&0u32.to_be_bytes()); // width
        tkhd_body.extend_from_slice(&0u32.to_be_bytes()); // height
        let tkhd_box = make_full_box(b"tkhd", 0, 0x000007, &tkhd_body);

        let mut trak_payload = Vec::with_capacity(tkhd_box.len() + mdia_box.len());
        trak_payload.extend_from_slice(&tkhd_box);
        trak_payload.extend_from_slice(&mdia_box);
        let trak_box = make_box(b"trak", &trak_payload);

        let mut mvhd_body = Vec::with_capacity(96);
        mvhd_body.extend_from_slice(&0u32.to_be_bytes()); // creation
        mvhd_body.extend_from_slice(&0u32.to_be_bytes()); // modification
        mvhd_body.extend_from_slice(&timescale.to_be_bytes());
        mvhd_body.extend_from_slice(&dur32.to_be_bytes());
        mvhd_body.extend_from_slice(&0x0001_0000u32.to_be_bytes()); // rate 1.0
        mvhd_body.extend_from_slice(&0x0100u16.to_be_bytes()); // volume 1.0
        mvhd_body.extend_from_slice(&[0u8; 10]); // reserved
        for &m in &identity_matrix {
            mvhd_body.extend_from_slice(&m.to_be_bytes());
        }
        mvhd_body.extend_from_slice(&[0u8; 24]); // pre_defined
        mvhd_body.extend_from_slice(&2u32.to_be_bytes()); // next_track_id = 2
        let mvhd_box = make_full_box(b"mvhd", 0, 0, &mvhd_body);

        let mut moov_payload = Vec::with_capacity(mvhd_box.len() + trak_box.len());
        moov_payload.extend_from_slice(&mvhd_box);
        moov_payload.extend_from_slice(&trak_box);
        make_box(b"moov", &moov_payload)
    };

    // Two-pass exact offset calculation (`ftyp` + `moov` + 8-byte `mdat` header)
    let provisional_moov = build_moov(0);
    let mdat_header_len = if raw_audio.len() + 8 > u32::MAX as usize {
        16usize
    } else {
        8usize
    };
    let exact_mdat_payload_offset = (ftyp_box.len() + provisional_moov.len() + mdat_header_len) as u64;
    let final_moov = build_moov(exact_mdat_payload_offset);

    let mut out = Vec::with_capacity(ftyp_box.len() + final_moov.len() + mdat_header_len + raw_audio.len());
    out.extend_from_slice(&ftyp_box);
    out.extend_from_slice(&final_moov);
    if mdat_header_len == 16 {
        out.extend_from_slice(&1u32.to_be_bytes());
        out.extend_from_slice(b"mdat");
        out.extend_from_slice(&((16 + raw_audio.len()) as u64).to_be_bytes());
    } else {
        out.extend_from_slice(&((8 + raw_audio.len()) as u32).to_be_bytes());
        out.extend_from_slice(b"mdat");
    }
    out.extend_from_slice(&raw_audio);

    Ok(out)
}

/// Re-aligns `stco` / `co64` chunk offsets inside `moov` to match `mdat`'s true payload offset
/// after taggers (such as `lofty`) expand `moov` by inserting `udta/meta/ilst` cover art before `mdat`.
pub fn fixup_mp4_chunk_offsets(data: &mut [u8]) -> bool {
    let mut moov_opt: Option<BoxHeader> = None;
    let mut mdat_opt: Option<BoxHeader> = None;
    let mut pos = 0usize;
    while let Some(b) = next_box(data, pos, data.len()) {
        if &b.fourcc == b"moov" {
            moov_opt = Some(b);
        } else if &b.fourcc == b"mdat" && mdat_opt.is_none() {
            mdat_opt = Some(b);
        }
        pos = b.end;
    }

    let (Some(moov), Some(mdat)) = (moov_opt, mdat_opt) else {
        return false;
    };
    let actual_mdat_data = mdat.payload_start() as i64;

    let Some(trak) = find_child_box(data, moov.payload_start(), moov.end, b"trak") else {
        return false;
    };
    let Some(mdia) = find_child_box(data, trak.payload_start(), trak.end, b"mdia") else {
        return false;
    };
    let Some(minf) = find_child_box(data, mdia.payload_start(), mdia.end, b"minf") else {
        return false;
    };
    let Some(stbl) = find_child_box(data, minf.payload_start(), minf.end, b"stbl") else {
        return false;
    };

    if let Some(stco) = find_child_box(data, stbl.payload_start(), stbl.end, b"stco") {
        let p = stco.payload_start();
        if p + 12 <= stco.end {
            let count =
                u32::from_be_bytes([data[p + 4], data[p + 5], data[p + 6], data[p + 7]]) as usize;
            let first =
                u32::from_be_bytes([data[p + 8], data[p + 9], data[p + 10], data[p + 11]]) as i64;
            let delta = actual_mdat_data - first;
            if delta == 0 {
                return false;
            }
            for i in 0..count {
                let off = p + 8 + i * 4;
                if off + 4 <= stco.end {
                    let old_v = u32::from_be_bytes([
                        data[off],
                        data[off + 1],
                        data[off + 2],
                        data[off + 3],
                    ]) as i64;
                    let new_v = (old_v + delta).max(0) as u32;
                    data[off..off + 4].copy_from_slice(&new_v.to_be_bytes());
                }
            }
            return true;
        }
    } else if let Some(co64) = find_child_box(data, stbl.payload_start(), stbl.end, b"co64") {
        let p = co64.payload_start();
        if p + 16 <= co64.end {
            let count =
                u32::from_be_bytes([data[p + 4], data[p + 5], data[p + 6], data[p + 7]]) as usize;
            let first = u64::from_be_bytes([
                data[p + 8],
                data[p + 9],
                data[p + 10],
                data[p + 11],
                data[p + 12],
                data[p + 13],
                data[p + 14],
                data[p + 15],
            ]) as i64;
            let delta = actual_mdat_data - first;
            if delta == 0 {
                return false;
            }
            for i in 0..count {
                let off = p + 8 + i * 8;
                if off + 8 <= co64.end {
                    let old_v = u64::from_be_bytes([
                        data[off],
                        data[off + 1],
                        data[off + 2],
                        data[off + 3],
                        data[off + 4],
                        data[off + 5],
                        data[off + 6],
                        data[off + 7],
                    ]) as i64;
                    let new_v = (old_v + delta).max(0) as u64;
                    data[off..off + 8].copy_from_slice(&new_v.to_be_bytes());
                }
            }
            return true;
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn extract_fragment_samples(
    input: &[u8],
    moof: &BoxHeader,
    mdat: &BoxHeader,
    trex_default_dur: u32,
    trex_default_size: u32,
    out_durations: &mut Vec<u32>,
    out_sizes: &mut Vec<u32>,
    out_raw_audio: &mut Vec<u8>,
) {
    let Some(traf) = find_child_box(input, moof.payload_start(), moof.end, b"traf") else {
        return;
    };

    let mut base_data_offset = moof.start as u64;
    let mut default_dur = if trex_default_dur > 0 { trex_default_dur } else { 1024 };
    let mut default_size = trex_default_size;

    if let Some(tfhd) = find_child_box(input, traf.payload_start(), traf.end, b"tfhd") {
        let p = tfhd.payload_start();
        if p + 8 <= tfhd.end {
            let flags = u32::from_be_bytes([0, input[p + 1], input[p + 2], input[p + 3]]);
            let mut cur = p + 8; // skip version/flags (4) + track_id (4)
            if flags & 0x000001 != 0 && cur + 8 <= tfhd.end {
                base_data_offset = u64::from_be_bytes([
                    input[cur],
                    input[cur + 1],
                    input[cur + 2],
                    input[cur + 3],
                    input[cur + 4],
                    input[cur + 5],
                    input[cur + 6],
                    input[cur + 7],
                ]);
                cur += 8;
            }
            if flags & 0x000002 != 0 {
                cur += 4;
            }
            if flags & 0x000008 != 0 && cur + 4 <= tfhd.end {
                default_dur =
                    u32::from_be_bytes([input[cur], input[cur + 1], input[cur + 2], input[cur + 3]]);
                cur += 4;
            }
            if flags & 0x000010 != 0 && cur + 4 <= tfhd.end {
                default_size =
                    u32::from_be_bytes([input[cur], input[cur + 1], input[cur + 2], input[cur + 3]]);
            }
        }
    }

    // Iterate over all `trun` boxes inside `traf`
    let mut tpos = traf.payload_start();
    let mut fallback_read_cursor = mdat.payload_start();

    while let Some(child) = next_box(input, tpos, traf.end) {
        if &child.fourcc == b"trun" {
            let p = child.payload_start();
            if p + 8 <= child.end {
                let flags = u32::from_be_bytes([0, input[p + 1], input[p + 2], input[p + 3]]);
                let sample_count =
                    u32::from_be_bytes([input[p + 4], input[p + 5], input[p + 6], input[p + 7]])
                        as usize;
                let mut cur = p + 8;

                let mut data_cursor = fallback_read_cursor;
                if flags & 0x000001 != 0 && cur + 4 <= child.end {
                    let rel = i32::from_be_bytes([
                        input[cur],
                        input[cur + 1],
                        input[cur + 2],
                        input[cur + 3],
                    ]) as i64;
                    let candidate = (base_data_offset as i64 + rel) as usize;
                    if candidate >= mdat.payload_start() && candidate <= mdat.end {
                        data_cursor = candidate;
                    }
                    cur += 4;
                }
                if flags & 0x000004 != 0 {
                    cur += 4;
                }

                for _ in 0..sample_count {
                    let dur = if flags & 0x000100 != 0 && cur + 4 <= child.end {
                        let v = u32::from_be_bytes([
                            input[cur],
                            input[cur + 1],
                            input[cur + 2],
                            input[cur + 3],
                        ]);
                        cur += 4;
                        v
                    } else {
                        default_dur
                    };

                    let sz = if flags & 0x000200 != 0 && cur + 4 <= child.end {
                        let v = u32::from_be_bytes([
                            input[cur],
                            input[cur + 1],
                            input[cur + 2],
                            input[cur + 3],
                        ]);
                        cur += 4;
                        v
                    } else {
                        default_size
                    };

                    if flags & 0x000400 != 0 {
                        cur += 4;
                    }
                    if flags & 0x000800 != 0 {
                        cur += 4;
                    }

                    let sz_usize = sz as usize;
                    if sz_usize > 0 && data_cursor + sz_usize <= mdat.end {
                        out_raw_audio.extend_from_slice(&input[data_cursor..data_cursor + sz_usize]);
                        out_durations.push(dur);
                        out_sizes.push(sz);
                        data_cursor += sz_usize;
                    }
                }
                fallback_read_cursor = data_cursor;
            }
        }
        tpos = child.end;
    }
}

/// Ensures concatenated HLS MP3 segments carry a valid MPEG Layer III `Info` (CBR/VBR) Xing seek header
/// with a 100-point TOC table so external players report exact duration and scrub smoothly.
pub fn ensure_seekable_mp3(input: &[u8]) -> Vec<u8> {
    // Locate first valid MPEG1 Layer III frame sync (`0xFF 0xFB` or `0xFF 0xFA`)
    let Some(first_sync) = find_mpeg1_l3_sync(input, 0) else {
        return input.to_vec();
    };

    // If first frame already contains Xing or Info tag, return unchanged
    let first_probe_end = (first_sync + 200).min(input.len());
    let head_slice = &input[first_sync..first_probe_end];
    if head_slice.windows(4).any(|w| w == b"Xing" || w == b"Info") {
        return input.to_vec();
    }

    // Scan MPEG1 Layer III frames to build frame count & byte offsets for 100-entry TOC
    let mut frame_offsets: Vec<usize> = Vec::with_capacity(8192);
    let mut cur = first_sync;
    let mut template_hdr = [0u8; 4];

    while cur + 4 <= input.len() {
        if let Some((frame_len, hdr)) = parse_mpeg1_l3_frame(&input[cur..cur + 4]) {
            if frame_offsets.is_empty() {
                template_hdr = hdr;
            }
            if cur + frame_len > input.len() {
                break;
            }
            frame_offsets.push(cur - first_sync);
            cur += frame_len;
        } else if let Some(next_s) = find_mpeg1_l3_sync(input, cur + 1) {
            cur = next_s;
        } else {
            break;
        }
    }

    if frame_offsets.len() < 8 {
        return input.to_vec();
    }

    // Build a 417-byte (128kbps 44.1kHz stereo) or matching frame size Info TOC frame
    let (xing_frame_len, _) = parse_mpeg1_l3_frame(&template_hdr).unwrap_or((417, template_hdr));
    if xing_frame_len < 160 {
        return input.to_vec();
    }

    let channel_mode = (template_hdr[3] >> 6) & 0x03;
    let side_info_len = if channel_mode == 3 { 17usize } else { 32usize }; // mono=17, stereo=32 for MPEG1
    let xing_offset = 4 + side_info_len;
    if xing_offset + 120 > xing_frame_len {
        return input.to_vec();
    }

    let audio_body = &input[first_sync..];
    let total_frames = (frame_offsets.len() + 1) as u32;

    let mut xing_frame = vec![0u8; xing_frame_len];
    xing_frame[0..4].copy_from_slice(&template_hdr);
    // Ensure protection bit = 1 (no CRC16) in header byte 1
    xing_frame[1] |= 0x01;
    // Ensure padding bit = 0 so xing_frame_len matches unpadded formula if needed
    let unpadded_len = {
        let mut h = xing_frame[0..4].to_vec();
        h[2] &= !0x02;
        parse_mpeg1_l3_frame(&[h[0], h[1], h[2], h[3]])
            .map(|(l, _)| l)
            .unwrap_or(xing_frame_len)
    };
    xing_frame.truncate(unpadded_len);
    xing_frame[2] &= !0x02;

    let total_bytes_adj = (unpadded_len + audio_body.len()) as u32;
    xing_frame[xing_offset..xing_offset + 4].copy_from_slice(b"Info");
    // Flags: Frames (0x01) | Bytes (0x02) | TOC (0x04) = 0x07
    xing_frame[xing_offset + 4..xing_offset + 8].copy_from_slice(&7u32.to_be_bytes());
    xing_frame[xing_offset + 8..xing_offset + 12].copy_from_slice(&total_frames.to_be_bytes());
    xing_frame[xing_offset + 12..xing_offset + 16].copy_from_slice(&total_bytes_adj.to_be_bytes());

    let n_frames = frame_offsets.len();
    let body_len = audio_body.len().max(1) as f64;
    for i in 0..100 {
        let f_idx = ((i as f64 / 100.0) * (n_frames as f64)) as usize;
        let byte_pos = frame_offsets[f_idx.min(n_frames - 1)] as f64;
        let toc_val = ((byte_pos / body_len) * 256.0).floor().clamp(0.0, 255.0) as u8;
        xing_frame[xing_offset + 16 + i] = toc_val;
    }

    let mut out = Vec::with_capacity(xing_frame.len() + audio_body.len());
    out.extend_from_slice(&xing_frame);
    out.extend_from_slice(audio_body);
    out
}

fn find_mpeg1_l3_sync(data: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while i + 4 <= data.len() {
        if data[i] == 0xFF && parse_mpeg1_l3_frame(&data[i..i + 4]).is_some() {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn parse_mpeg1_l3_frame(hdr: &[u8]) -> Option<(usize, [u8; 4])> {
    if hdr.len() < 4 || hdr[0] != 0xFF || (hdr[1] & 0xE0) != 0xE0 {
        return None;
    }
    let version_id = (hdr[1] >> 3) & 0x03;
    let layer_id = (hdr[1] >> 1) & 0x03;
    if version_id != 3 || layer_id != 1 {
        // Only MPEG Version 1 (3), Layer III (1)
        return None;
    }
    let bitrate_idx = ((hdr[2] >> 4) & 0x0F) as usize;
    let sr_idx = ((hdr[2] >> 2) & 0x03) as usize;
    let padding = ((hdr[2] >> 1) & 0x01) as usize;
    if bitrate_idx == 0 || bitrate_idx == 15 || sr_idx == 3 {
        return None;
    }
    const BITRATES_KBPS: [usize; 16] = [
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    const SAMPLE_RATES: [usize; 3] = [44100, 48000, 32000];
    let bitrate = BITRATES_KBPS[bitrate_idx] * 1000;
    let sr = SAMPLE_RATES[sr_idx];
    let frame_len = (144 * bitrate) / sr + padding;
    if frame_len < 36 {
        return None;
    }
    Some((frame_len, [hdr[0], hdr[1], hdr[2], hdr[3]]))
}
