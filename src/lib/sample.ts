/**
 * APIキーなしでアプリを体験するためのサンプル論文と簡易台本生成。
 * 実在の論文「Attention Is All You Need」(Vaswani et al., 2017) の要旨を
 * 平易な言葉で再構成したデモ用の本文（外部送信なし・学習用の短い要約）。
 */

export const SAMPLE_PAPER_TITLE = 'Attention Is All You Need（Transformer の提案）';

export const SAMPLE_PAPER_AUTHORS = ['Ashish Vaswani', 'Noam Shazeer', 'Niki Parmar', 'Jakob Uszkoreit'];

export const SAMPLE_PAPER_TEXT = `Attention Is All You Need

Abstract
The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely. Experiments on two machine translation tasks show these models to be superior in quality while being more parallelizable and requiring significantly less time to train.

1 Introduction
Recurrent neural networks, long short-term memory and gated recurrent neural networks in particular, have been firmly established as state of the art approaches in sequence modeling and transduction problems such as language modeling and machine translation. Recurrent models typically factor computation along the symbol positions of the input and output sequences. This inherently sequential nature precludes parallelization within training examples, which becomes critical at longer sequence lengths.

Attention mechanisms have become an integral part of compelling sequence modeling and transduction models in various tasks, allowing modeling of dependencies without regard to their distance in the input or output sequences. In this work we propose the Transformer, a model architecture eschewing recurrence and instead relying entirely on an attention mechanism to draw global dependencies between input and output.

2 Background
Reducing sequential computation has also been the goal of extended neural GPU, ByteNet and ConvS2S. In these models the number of operations required to relate signals from two arbitrary input or output positions grows with the distance between positions. This makes it more difficult to learn dependencies between distant positions. In the Transformer this is reduced to a constant number of operations.

3 Model Architecture
Most competitive neural sequence transduction models have an encoder-decoder structure. The Transformer follows this overall architecture using stacked self-attention and point-wise fully connected layers for both the encoder and decoder.

3.1 Encoder and Decoder Stacks
The encoder is composed of a stack of six identical layers. Each layer has two sub-layers: multi-head self-attention, and a simple position-wise fully connected feed-forward network. The decoder is also composed of a stack of six identical layers, adding a third sub-layer which performs multi-head attention over the output of the encoder stack. We employ residual connections around each of the sub-layers, followed by layer normalization. To facilitate these residual connections, all sub-layers produce outputs of dimension 512.

3.2 Attention
An attention function can be described as mapping a query and a set of key-value pairs to an output. We call our particular attention "Scaled Dot-Product Attention". The input consists of queries and keys of dimension d_k, and values of dimension d_v. We compute the dot products of the query with all keys, divide each by the square root of d_k, and apply a softmax function to obtain the weights on the values.

Multi-head attention allows the model to jointly attend to information from different representation subspaces at different positions. Instead of performing a single attention function, we linearly project the queries, keys and values h times with different learned linear projections.

3.3 Positional Encoding
Since our model contains no recurrence and no convolution, in order to make use of the order of the sequence, we must inject some information about the relative or absolute position of the tokens. To this end, we add "positional encodings" to the input embeddings at the bottom of the encoder and decoder stacks, using sine and cosine functions of different frequencies.

4 Why Self-Attention
In this section we compare various aspects of self-attention layers to the recurrent and convolutional layers commonly used for mapping one variable-length sequence to another. A self-attention layer connects all positions with a constant number of sequentially executed operations, whereas a recurrent layer requires sequential operations. A self-attention layer is faster than a recurrent layer when the sequence length is smaller than the representation dimensionality.

5 Training
We trained on the standard WMT 2014 English-German dataset, and on the WMT 2014 English-French dataset. We used the Adam optimizer with a warmup schedule for the learning rate. We used dropout and label smoothing for regularization. Our model achieved 28.4 BLEU on the WMT 2014 English-to-German translation task, improving over the previous best results by more than 2 BLEU. On the English-to-French task, our big model achieves a BLEU score of 41.0.

6 Conclusion
In this work, we presented the Transformer, the first sequence transduction model based entirely on attention, replacing the recurrent layers most commonly used in encoder-decoder architectures with multi-headed self-attention. We are excited about the future of attention-based models and plan to apply them to other tasks. We plan to extend the Transformer to problems involving input and output modalities other than text, and to investigate local, restricted attention mechanisms.
`;

export const SAMPLE_PAPER_META = {
  title: 'Attention Is All You Need',
  authors: SAMPLE_PAPER_AUTHORS,
  pageCount: 15,
  charCount: SAMPLE_PAPER_TEXT.replace(/\s+/g, ' ').length,
  fileName: 'attention-is-all-you-need.pdf',
};
