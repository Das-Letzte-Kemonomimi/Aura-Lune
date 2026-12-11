//! Runs the encoders on tiny stand-in ONNX models with the real inputs and outputs.

mod common;

use common::{tone, TempFile, MERGES, VOCAB};
use prost::Message;
use sound_embed::{AudioEncoder, EmbedError, TextEncoder, FRAMES, MEL_BANDS, WINDOW_SAMPLES};
use tract_onnx::pb;

const FLOAT: i32 = pb::tensor_proto::DataType::Float as i32;
const INT64: i32 = pb::tensor_proto::DataType::Int64 as i32;

fn value(name: &str, elem_type: i32, shape: &[usize]) -> pb::ValueInfoProto {
    let dim = shape
        .iter()
        .map(|d| pb::tensor_shape_proto::Dimension {
            value: Some(pb::tensor_shape_proto::dimension::Value::DimValue(
                *d as i64,
            )),
            ..Default::default()
        })
        .collect();
    pb::ValueInfoProto {
        name: name.to_string(),
        r#type: Some(pb::TypeProto {
            value: Some(pb::type_proto::Value::TensorType(pb::type_proto::Tensor {
                elem_type,
                shape: Some(pb::TensorShapeProto { dim }),
            })),
            ..Default::default()
        }),
        ..Default::default()
    }
}

fn node(
    op: &str,
    inputs: &[&str],
    output: &str,
    attribute: Vec<pb::AttributeProto>,
) -> pb::NodeProto {
    pb::NodeProto {
        op_type: op.to_string(),
        name: format!("{op}_{output}"),
        input: inputs.iter().map(|s| s.to_string()).collect(),
        output: vec![output.to_string()],
        attribute,
        ..Default::default()
    }
}

fn int_attribute(name: &str, value: i64) -> pb::AttributeProto {
    pb::AttributeProto {
        name: name.to_string(),
        r#type: pb::attribute_proto::AttributeType::Int as i32,
        i: value,
        ..Default::default()
    }
}

fn model(
    name: &str,
    nodes: Vec<pb::NodeProto>,
    inputs: Vec<pb::ValueInfoProto>,
    output: pb::ValueInfoProto,
) -> TempFile {
    let proto = pb::ModelProto {
        ir_version: 7,
        opset_import: vec![pb::OperatorSetIdProto {
            version: 13,
            ..Default::default()
        }],
        graph: Some(pb::GraphProto {
            name: "stand-in".to_string(),
            node: nodes,
            input: inputs,
            output: vec![output],
            ..Default::default()
        }),
        ..Default::default()
    };
    TempFile::new(name, &proto.encode_to_vec())
}

/// "Embeds" a clip as the average level of each mel band.
fn audio_model(name: &str) -> TempFile {
    let axes = pb::AttributeProto {
        name: "axes".to_string(),
        r#type: pb::attribute_proto::AttributeType::Ints as i32,
        ints: vec![1, 2],
        ..Default::default()
    };
    model(
        name,
        vec![node(
            "ReduceMean",
            &["input_features"],
            "audio_embeds",
            vec![axes, int_attribute("keepdims", 0)],
        )],
        vec![value("input_features", FLOAT, &[1, 1, FRAMES, MEL_BANDS])],
        value("audio_embeds", FLOAT, &[1, MEL_BANDS]),
    )
}

#[test]
fn a_clip_becomes_a_unit_length_embedding() {
    let file = audio_model("audio.onnx");
    let encoder = AudioEncoder::load(&file.0).expect("load stand-in");
    let embedding = encoder
        .embed(&tone(1_000.0, WINDOW_SAMPLES))
        .expect("embed");

    assert_eq!(embedding.len(), MEL_BANDS);
    let length: f32 = embedding.iter().map(|v| v * v).sum();
    assert!((length - 1.0).abs() < 1e-4);
}

#[test]
fn an_empty_clip_is_refused() {
    let file = audio_model("empty.onnx");
    let encoder = AudioEncoder::load(&file.0).expect("load stand-in");
    assert!(matches!(encoder.embed(&[]), Err(EmbedError::EmptyInput(_))));
}

#[test]
fn a_missing_or_damaged_model_is_a_load_error() {
    let damaged = TempFile::new("damaged.onnx", b"not a model");
    assert!(matches!(
        AudioEncoder::load(&damaged.0),
        Err(EmbedError::Load(_))
    ));
    assert!(matches!(
        AudioEncoder::load(std::path::Path::new("/nonexistent/model.onnx")),
        Err(EmbedError::Load(_))
    ));
}

#[test]
fn text_reaches_the_model_as_token_ids_and_mask() {
    // Output = ids − mask, so swapping the two inputs would flip every sign. The mask is
    // declared first to check that inputs are matched by name, not position.
    let file = model(
        "text.onnx",
        vec![
            node(
                "Sub",
                &["input_ids", "attention_mask"],
                "difference",
                vec![],
            ),
            node(
                "Cast",
                &["difference"],
                "text_embeds",
                vec![int_attribute("to", i64::from(FLOAT))],
            ),
        ],
        vec![
            value("attention_mask", INT64, &[1, 64]),
            value("input_ids", INT64, &[1, 64]),
        ],
        value("text_embeds", FLOAT, &[1, 64]),
    );
    let vocab = TempFile::new("vocab.json", VOCAB.as_bytes());
    let merges = TempFile::new("merges.txt", MERGES.as_bytes());
    let encoder = TextEncoder::load(&file.0, &vocab.0, &merges.0).expect("load stand-in");

    let embedding = encoder.embed("rain").expect("embed");

    // ids <s> rain </s> <pad>… = 0 10 2 1…, mask 1 1 1 0…
    assert!(embedding[0] < 0.0);
    assert!((embedding[1] / embedding[2] - 9.0).abs() < 1e-4);
    assert!((embedding[3] - embedding[2]).abs() < 1e-6);
    assert!(matches!(
        encoder.embed("   "),
        Err(EmbedError::EmptyInput(_))
    ));
}
